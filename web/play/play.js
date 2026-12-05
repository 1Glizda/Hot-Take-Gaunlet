const STORE_KEY = 'brk_lan_session_v1';

const BOT_NAMES = [
  'RADAR BOT', 'PLASMA DUCK', 'CAPTAIN CORE', 'VISOR ACE',
  'ORBIT IMP', 'NOIR MECH', 'CYBER SHARK', 'NOVA KITTY',
  'ASTRO TANK', 'JELLY DRONE', 'TURBO SCOUT', 'TITAN RIG',
  'NEON ROGUE', 'VOLT WIZARD', 'PUPPY POD', 'OCTO BOSS',
];

const elHud = document.getElementById('hud');
const elHudAvatar = document.getElementById('hud-avatar');
const elHudName = document.getElementById('hud-name');
const elHudRole = document.getElementById('hud-role');
const elHudVip = document.getElementById('hud-vip');
const elHudScore = document.getElementById('hud-score');
const elHudConn = document.getElementById('hud-conn');
const elTimerRow = document.getElementById('timer-row');
const elTimerSecs = document.getElementById('timer-secs');
const elTimerFill = document.getElementById('timer-fill');
const elStage = document.getElementById('stage');
const elToast = document.getElementById('toast');
const elPauseVeil = document.getElementById('pause-veil');
const elPauseTitle = document.getElementById('pause-title');
const elPauseSub = document.getElementById('pause-sub');

function syncPauseOverlay() {
  if (!elPauseVeil) return;
  const paused = Boolean(viewState?.paused && viewState?.player);
  elPauseVeil.classList.toggle('hidden', !paused);
  if (paused) {
    const ro = isRo();
    if (elPauseTitle) elPauseTitle.textContent = ro ? 'JOC ÎN PAUZĂ' : 'GAME PAUSED';
    if (elPauseSub) elPauseSub.textContent = ro ? 'Așteptăm gazda să reia meciul.' : 'Waiting for the host to resume.';
  }
}
const elSelfieInput = document.getElementById('selfie-input');

let ws = null;
let session = loadSession();
let viewState = null;
let phaseTotalMs = 30000;
let lastPhaseSeen = null;
let reconnectAttempt = 0;
let reconnectTimer = null;
let toastTimer = null;
let otBatch = { left: 0, right: 0 };
let otTotalTaps = 0;
let otFlushTimer = null;
let localSelfiePreview = null;
let inlineErrorMsg = '';
let hintOpen = false;
let lastWriteKey = '';
let defaultLang = 'ro';

function isRo() {
  return (viewState?.language || defaultLang) === 'ro';
}

fetch('/api/info')
  .then((r) => (r.ok ? r.json() : null))
  .then((info) => {
    if (info?.language === 'en' || info?.language === 'ro') {
      defaultLang = info.language;
      if (!viewState) render();
    }
  })
  .catch(() => {});

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
  } catch {
    return null;
  }
}

function saveSession(data) {
  session = data;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
  } catch {}
}

function showToast(msg, isOk = false) {
  elToast.textContent = msg;
  elToast.classList.toggle('ok', isOk);
  elToast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elToast.classList.add('hidden'), 3000);
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function playerAvatarInfo(p) {
  if (p?.hasCustomAvatar && p?.id) {
    return { src: localSelfiePreview || `/api/avatar/${encodeURIComponent(p.id)}?v=${p.avatarVersion || 1}`, isSelfie: true };
  }
  return { src: `/assets/sprites/avatars/avatar_${p?.avatarIndex ?? 0}_sq.webp`, isSelfie: false };
}

function sendMsg(t, d = {}) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ t, v: 1, d }));
    return true;
  }
  return false;
}

// Client-side Canvas center-crop + compression (128x128 JPEG, <= 16 KB) for 150-player M1 RAM budget
async function compressSelfieFile(file) {
  let bitmap;
  if (typeof createImageBitmap === 'function') {
    bitmap = await createImageBitmap(file);
  } else {
    bitmap = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const sw = bitmap.width;
  const sh = bitmap.height;
  const side = Math.min(sw, sh);
  const sx = Math.floor((sw - side) / 2);
  const sy = Math.floor((sh - side) / 2);
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
  if (bitmap.close) bitmap.close();

  for (const q of [0.78, 0.64, 0.50, 0.38]) {
    const dataUrl = canvas.toDataURL('image/jpeg', q);
    if (dataUrl.length <= 22000) return dataUrl;
  }
  return canvas.toDataURL('image/jpeg', 0.3);
}

elSelfieInput.addEventListener('change', async () => {
  const file = elSelfieInput.files?.[0];
  elSelfieInput.value = '';
  if (!file) return;
  try {
    const dataUrl = await compressSelfieFile(file);
    localSelfiePreview = dataUrl;
    const kb = Math.max(1, Math.round((dataUrl.length * 0.75) / 1024));
    if (sendMsg('UPDATE_AVATAR', { selfieDataUrl: dataUrl })) {
      navigator.vibrate?.(15);
      showToast(`Selfie updated! (${kb} KB)`, true);
    } else {
      showToast('Reconnecting… try selfie again in a moment.');
    }
  } catch {
    showToast('Could not read photo. Try another shot.');
  }
});

function connectWs(onOpenAction) {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}/ws`);
  elHudConn.classList.add('reconnecting');

  ws.addEventListener('open', () => {
    reconnectAttempt = 0;
    elHudConn.classList.remove('reconnecting');
    if (onOpenAction) {
      onOpenAction();
    } else if (session?.token && session?.roomCode) {
      sendMsg('REJOIN', { roomCode: session.roomCode, token: session.token });
    }
  });

  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    handleServerMsg(msg);
  });

  ws.addEventListener('close', (e) => {
    if (e.target !== ws) return; // an older socket this page already replaced
    elHudConn.classList.add('reconnecting');
    if (e.code === 4001) {
      // the game was opened in another tab or on another device: stay quiet until this tab is used again
      showToast(isRo() ? 'Jocul e deschis în alt tab' : 'Game opened in another tab');
      return;
    }
    if (session?.token) scheduleReconnect();
  });
}
function handleServerMsg(msg) {
    if (msg.t === 'JOIN_OK') {
      inlineErrorMsg = '';
      saveSession({
        roomCode: msg.d.roomCode,
        token: msg.d.token,
        playerId: msg.d.playerId,
        name: msg.d.view?.player?.name || session?.name,
      });
      if (!msg.d.view?.player?.hasCustomAvatar) localSelfiePreview = null;
      applyView(msg.d.view);
    } else if (msg.t === 'PLAYER_STATE') {
      if (!msg.d?.player?.hasCustomAvatar) localSelfiePreview = null;
      applyView(msg.d);
    } else if (msg.t === 'TIMER_SYNC' || msg.t === 'PAUSE_STATE') {
      if (viewState) {
        viewState.phaseEndsAt = msg.d.phaseEndsAt;
        if (typeof msg.d.paused === 'boolean') {
          viewState.paused = msg.d.paused;
          syncPauseOverlay();
        }
        if (typeof msg.d.lockIn === 'boolean' && viewState.stage2) {
          viewState.stage2.lockIn = msg.d.lockIn;
          if (msg.d.lockIn) navigator.vibrate?.([15, 30, 15]);
          render();
        }
      }
    } else if (msg.t === 'HYPE_STATE') {
      hypeLeft = msg.d.left;
      hypeCooldownUntil = msg.d.cooldownMs > 0 ? Date.now() + msg.d.cooldownMs : 0;
      syncHypeBar();
    } else if (msg.t === 'ANSWER_ACK') {
      inlineErrorMsg = '';
      if (viewState?.stage1) viewState.stage1.submitted = true;
      navigator.vibrate?.(12);
      render();
    } else if (msg.t === 'ERROR') {
      const text = msg.d.message || 'Action rejected';
      showToast(text);
      if (msg.d.code === 'DUPLICATE' || msg.d.code === 'TOO_CLOSE' || msg.d.code === 'EMPTY') {
        inlineErrorMsg = text;
        const box = document.getElementById('inline-err');
        if (box) {
          box.textContent = text;
          box.classList.remove('hidden');
        }
      }
      if (['HINT_TOO_EXPENSIVE', 'NO_HINT', 'BAD_TIER'].includes(msg.d.code)) render(); // re-enable the clue buttons
      if (msg.d.code === 'WRONG_ROOM' || msg.d.code === 'KICKED') {
        localStorage.removeItem(STORE_KEY);
        session = null;
        viewState = null;
        localSelfiePreview = null;
        render();
      }
    }
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  const base = Math.min(5000, 400 * Math.pow(2, reconnectAttempt));
  const jitter = Math.floor(Math.random() * 300);
  reconnectAttempt++;
  reconnectTimer = setTimeout(() => connectWs(), base + jitter);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && session?.token && (!ws || ws.readyState !== WebSocket.OPEN)) {
    reconnectAttempt = 0;
    connectWs();
  }
});

setInterval(() => {
  if (ws && ws.readyState === WebSocket.OPEN) sendMsg('HEARTBEAT');
}, 15000);

setInterval(() => {
  if (!viewState || !viewState.phaseEndsAt || viewState.phase === 'LOBBY' || viewState.phase === 'END_GAME' || viewState.paused) {
    elTimerRow.classList.add('hidden');
    return;
  }
  elTimerRow.classList.remove('hidden');
  const rem = Math.max(0, viewState.phaseEndsAt - Date.now());
  const pct = Math.max(0, Math.min(100, (rem / Math.max(1000, phaseTotalMs)) * 100));
  elTimerFill.style.width = `${pct}%`;
  elTimerFill.classList.toggle('urgent', pct <= 22);
  const secs = Math.ceil(rem / 1000);
  elTimerSecs.textContent = `${secs}s`;
  elTimerSecs.classList.toggle('urgent', secs <= 5);
}, 180);

function applyView(v) {
  if (!v) return;
  if (v.phase !== lastPhaseSeen) {
    lastPhaseSeen = v.phase;
    phaseTotalMs = Math.max(1000, (v.phaseEndsAt || 0) - Date.now());
    otBatch = { left: 0, right: 0 };
    otTotalTaps = 0;
    inlineErrorMsg = '';
    hintOpen = false;
  }
  viewState = v;
  syncPauseOverlay();
  render();
}

const ICONS = {
  bulb: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/></svg>',
  eyeOff: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20C7 20 2.73 16.11 1 12a11.8 11.8 0 0 1 4.06-5.16"/><path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c5 0 9.27 3.89 11 8a11.8 11.8 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>',
  flame: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2c1 3 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-4 2-5 0 2 1.5 3 2.5 3C11.5 7.5 11 4.5 12 2z"/></svg>',
  zap: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  smile: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>',
  clap: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>',
  star: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
  boo: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3H10z"/><path d="M17 2h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3"/></svg>',
  lock: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  trophy: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4a2 2 0 0 1-2-2V5h4"/><path d="M18 9h2a2 2 0 0 0 2-2V5h-4"/><path d="M6 5h12v5a6 6 0 0 1-12 0V5z"/><path d="M12 16v4"/><path d="M8 20h8"/></svg>',
  coin: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M14.5 9.5a2.5 2.5 0 0 0-5 0c0 2 5 1.5 5 4a2.5 2.5 0 0 1-5 0"/><path d="M12 6v12"/></svg>',
  camera: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>',
  tv: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="7" width="20" height="15" rx="2"/><polyline points="17 2 12 7 7 2"/></svg>',
  refresh: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>',
};

const HYPE_BUTTONS = [
  { kind: 'fire', ro: 'HYPE', en: 'HYPE', color: '#FB7185', emoji: '🔥' },
  { kind: 'zap', ro: 'BOOST', en: 'BOOST', color: '#38BDF8', emoji: '⚡' },
  { kind: 'laugh', ro: 'HAHA', en: 'HAHA', color: '#FCD34D', emoji: '😂' },
  { kind: 'clap', ro: 'BRAVO', en: 'BRAVO', color: '#34D399', emoji: '👏' },
  { kind: 'wow', ro: 'GENIAL', en: 'GENIUS', color: '#C084FC', emoji: '🤯' },
  { kind: 'boo', ro: 'HUUU', en: 'NOPE', color: '#F43F5E', emoji: '👎' },
];

// Mirror of the server's reaction budget (server/engine/reaction-limit.mjs); the server decides.
let hypeCooldownUntil = 0;
let hypeLeft = 10;

function hypeStatusText() {
  const ro = isRo();
  const secs = Math.ceil((hypeCooldownUntil - Date.now()) / 1000);
  if (secs > 0) {
    const t = secs >= 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : `${secs}s`;
    return ro ? `PAUZĂ LA REACȚII · ${t}` : `REACTIONS COOLING DOWN · ${t}`;
  }
  if (hypeLeft <= 3) return ro ? `ÎNCĂ ${hypeLeft} ${hypeLeft === 1 ? 'REACȚIE' : 'REACȚII'}` : `${hypeLeft} ${hypeLeft === 1 ? 'REACTION' : 'REACTIONS'} LEFT`;
  return '';
}

function renderHypeBar() {
  const ro = isRo();
  const cooling = hypeCooldownUntil > Date.now();
  const status = hypeStatusText();
  return `
    <div class="hype-status ${status ? '' : 'hidden'}" aria-live="polite">${status}</div>
    <div class="hype-row ${cooling ? 'is-cooling' : ''}">
      ${HYPE_BUTTONS.map(
        (b) => `<button type="button" class="hype-btn" data-hype="${b.kind}" style="--hc:${b.color}" ${cooling ? 'disabled' : ''}><span class="hype-ico" aria-hidden="true">${b.emoji}</span><span>${ro ? b.ro : b.en}</span></button>`
      ).join('')}
    </div>
  `;
}

function syncHypeBar() {
  const cooling = hypeCooldownUntil > Date.now();
  if (!cooling && hypeCooldownUntil) {
    hypeCooldownUntil = 0;
    hypeLeft = 10;
  }
  const status = hypeStatusText();
  for (const el of document.querySelectorAll('.hype-status')) {
    el.textContent = status;
    el.classList.toggle('hidden', !status);
  }
  for (const row of document.querySelectorAll('.hype-row')) {
    row.classList.toggle('is-cooling', cooling);
    for (const b of row.querySelectorAll('.hype-btn')) b.disabled = cooling;
  }
}
setInterval(() => { if (hypeCooldownUntil) syncHypeBar(); }, 500);

function bindHypeBar(root = elStage) {
  for (const hb of root.querySelectorAll('.hype-btn')) {
    hb.addEventListener('click', () => {
      navigator.vibrate?.(10);
      sendMsg('HYPE_PULSE', { kind: hb.dataset.hype });
      hb.classList.remove('hype-pop');
      void hb.offsetWidth;
      hb.classList.add('hype-pop');
      const pop = document.createElement('span');
      pop.className = 'hype-sent';
      pop.textContent = '+1';
      hb.appendChild(pop);
      setTimeout(() => pop.remove(), 440);
    });
  }
}

function renderHintMarkup(stageObj) {
  if (!stageObj?.hasHint) return '';
  const ro = isRo();
  const owned = stageObj.hintTier || 0;
  const offers = stageObj.hintOffers || [];
  // The server sends the clue already masked for the tier bought (server/engine/hints.mjs)
  const clue = owned && stageObj.hint
    ? `
      <button type="button" id="btn-hint-toggle" class="hint-toggle ${hintOpen ? 'open' : ''}">
        ${hintOpen ? `${ICONS.eyeOff}${ro ? 'ASCUNDE INDICIUL' : 'HIDE CLUE'}` : `${ICONS.bulb}${ro ? 'ARATĂ INDICIUL CUMPĂRAT' : 'SHOW UNLOCKED CLUE'}`}
      </button>
      <div id="hint-box" class="hint-box ${hintOpen ? '' : 'hidden'}">${escapeHtml(stageObj.hint)}</div>`
    : '';
  const anyBlocked = offers.some((o) => !o.affordable);
  const shop = offers.length
    ? `
      <div class="hint-shop-label">${owned ? (ro ? 'VREI MAI MULT?' : 'WANT MORE?') : (ro ? 'CUMPĂRĂ UN INDICIU' : 'BUY A CLUE')}</div>
      <div class="hint-tiers">
        ${offers.map((o) => `
          <button type="button" class="hint-tier" data-tier="${o.tier}" ${o.affordable ? '' : 'disabled'}>
            <span class="hint-tier-name">${escapeHtml(o.label)}</span>
            <span class="hint-tier-cost">-$${o.cost}</span>
          </button>`).join('')}
      </div>
      ${anyBlocked ? `<div class="hint-shop-note">${ro ? 'Poți coborî cel mult până la -$250.' : 'You can go down to -$250 at most.'}</div>` : ''}`
    : '';
  return `<div class="hint-wrap">${clue}${shop}</div>`;
}

function bindHintToggle() {
  for (const b of document.querySelectorAll('.hint-tier')) {
    b.addEventListener('click', () => {
      navigator.vibrate?.(12);
      hintOpen = true;
      for (const x of document.querySelectorAll('.hint-tier')) x.disabled = true; // one purchase in flight
      sendMsg('BUY_HINT', { tier: Number(b.dataset.tier) });
    });
  }
  const btn = document.getElementById('btn-hint-toggle');
  const box = document.getElementById('hint-box');
  if (!btn || !box) return;
  btn.addEventListener('click', () => {
    const ro = isRo();
    hintOpen = !hintOpen;
    navigator.vibrate?.(8);
    btn.classList.toggle('open', hintOpen);
    btn.innerHTML = hintOpen
      ? `${ICONS.eyeOff}${ro ? 'ASCUNDE INDICIUL' : 'HIDE CLUE'}`
      : `${ICONS.bulb}${ro ? 'ARATĂ INDICIUL CUMPĂRAT' : 'SHOW UNLOCKED CLUE'}`;
    box.classList.toggle('hidden', !hintOpen);
  });
}

function renderHud() {
  if (!viewState?.player) {
    elHud.classList.add('hidden');
    return;
  }
  const p = viewState.player;
  const av = playerAvatarInfo(p);
  elHud.classList.remove('hidden');
  elHudAvatar.src = av.src;
  elHudAvatar.classList.toggle('is-selfie', av.isSelfie);
  elHudName.textContent = p.name;
  elHudScore.textContent = `$${p.score}`;
  elHudRole.textContent = p.role;
  elHudRole.className = `role-badge ${p.role === 'AUDIENCE' ? 'audience' : p.role === 'FINALIST' ? 'finalist' : ''}`;
  elHudVip.classList.toggle('hidden', !p.isVip);
}

function renderJoin() {
  const ro = isRo();
  const params = new URLSearchParams(location.search);
  const preRoom = (params.get('room') || '').toUpperCase().slice(0, 4);
  elStage.innerHTML = `
    <div class="logo-lockup">
      <img class="logo-lines" src="/assets/sprites/ui/logo_main.webp" alt="" />
      <img class="logo-wordmark" src="/assets/sprites/ui/vip_banner.webp" alt="BRACKETEERING" />
    </div>
    <form id="join-form" class="card">
      <div class="eyebrow">${ro ? 'INTRĂ ÎN TURNEU' : 'ENTER THE TOURNAMENT'}</div>
      <label class="field-label" for="inp-room">${ro ? 'Cod Cameră' : 'Room Code'}</label>
      <input id="inp-room" class="text-input room-input" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" style="text-transform:uppercase;" value="${escapeHtml(preRoom)}" placeholder="ABCD" required />
      <label class="field-label" for="inp-name">${ro ? 'Numele tău' : 'Your Name'}</label>
      <input id="inp-name" class="text-input" maxlength="14" autocomplete="off" placeholder="${ro ? 'MAX 14 CARACTERE' : 'MAX 14 CHARS'}" required />
      <button type="submit" class="btn">${ro ? 'INTRĂ ÎN ARENĂ' : 'JOIN ARENA'}</button>
    </form>
  `;
  const roomInp = document.getElementById('inp-room');
  roomInp?.addEventListener('input', () => {
    const clean = roomInp.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (roomInp.value !== clean) roomInp.value = clean;
  });
  document.getElementById('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const roomCode = document.getElementById('inp-room').value.trim().toUpperCase();
    const name = document.getElementById('inp-name').value.trim().toUpperCase();
    if (roomCode.length !== 4 || !name) return showToast(ro ? 'Introdu codul de 4 litere și numele.' : 'Enter a 4-letter room code and name.');
    const joinNow = () => sendMsg('JOIN', { roomCode, name });
    if (ws && ws.readyState === WebSocket.OPEN) joinNow();
    else connectWs(joinNow);
  });
}

function render() {
  renderHud();
  if (!viewState) {
    renderJoin();
    return;
  }

  const ph = viewState.phase;
  const p = viewState.player;
  const av = playerAvatarInfo(p);

  if (ph === 'LOBBY') {
    const ro = isRo();
    const curIdx = p.avatarIndex ?? 0;
    const caption = av.isSelfie ? (ro ? 'SELFIE PERSONALIZAT' : 'CUSTOM SELFIE AVATAR') : `BOT #${String(curIdx + 1).padStart(2, '0')} · ${BOT_NAMES[curIdx] || 'CHALLENGER'}`;
    const stripHtml = Array.from({ length: 16 }, (_, i) => `
      <button type="button" class="av-chip ${!av.isSelfie && curIdx === i ? 'active' : ''}" data-idx="${i}" aria-label="Character ${i + 1}">
        <img src="/assets/sprites/avatars/avatar_${i}_sq.webp" alt="" />
      </button>
    `).join('');

    elStage.innerHTML = `
      <div class="card avatar-studio">
        <div class="eyebrow">${ro ? 'LOBBY · ALEGE-ȚI AVATARUL' : 'LOBBY · CUSTOMIZE YOUR AVATAR'}</div>
        <div class="avatar-stage-row">
          <button type="button" id="btn-prev-av" class="nav-arrow" aria-label="Previous character">◀</button>
          <div class="avatar-preview-ring ${av.isSelfie ? 'selfie-mode' : ''}">
            <img class="avatar-preview-img" src="${av.src}" alt="" />
          </div>
          <button type="button" id="btn-next-av" class="nav-arrow" aria-label="Next character">▶</button>
        </div>
        <div class="avatar-caption">${escapeHtml(caption)}</div>

        <div class="avatar-strip">${stripHtml}</div>

        <div class="selfie-actions ${av.isSelfie ? 'two-col' : ''}">
          <button type="button" id="btn-selfie" class="btn cyan">${ICONS.camera}${av.isSelfie ? (ro ? 'REFĂ SELFIE' : 'RETAKE SELFIE') : (ro ? 'FĂ UN SELFIE' : 'TAKE A SELFIE')}</button>
          ${av.isSelfie ? `<button type="button" id="btn-use-bot" class="btn ghost">${ro ? 'FOLOSEȘTE ROBOT' : 'USE BOT CHARACTER'}</button>` : ''}
        </div>

        ${p.isVip
          ? `<button type="button" id="btn-vip-start" class="btn gold">${ro ? 'TOATĂ LUMEA E AICI · START JOC' : "EVERYBODY'S IN · START GAME"}</button>`
          : `<p style="margin:12px 0 0;color:var(--muted);font-size:0.96rem">${ro ? 'Privește ecranul mare. Așteptăm gazda să înceapă.' : 'Watch the Big Screen. Waiting for Host or VIP to start.'}</p>`
        }
      </div>
    `;

    const pickChar = (idx) => {
      const next = (idx + 16) % 16;
      localSelfiePreview = null;
      navigator.vibrate?.(8);
      sendMsg('UPDATE_AVATAR', { avatarIndex: next, clearSelfie: true });
    };
    document.getElementById('btn-prev-av')?.addEventListener('click', () => pickChar(curIdx - 1));
    document.getElementById('btn-next-av')?.addEventListener('click', () => pickChar(curIdx + 1));
    for (const chip of elStage.querySelectorAll('.av-chip')) {
      chip.addEventListener('click', () => pickChar(Number(chip.dataset.idx)));
    }
    document.getElementById('btn-selfie')?.addEventListener('click', () => elSelfieInput.click());
    document.getElementById('btn-use-bot')?.addEventListener('click', () => pickChar(curIdx));
    document.getElementById('btn-vip-start')?.addEventListener('click', () => {
      sendMsg('HOST_COMMAND', { cmd: 'START_GAME' });
    });
    return;
  }

  if (ph === 'STAGE1_INTRO') {
    const ro = isRo();
    elStage.innerHTML = `
      <div class="card big-status">
        <div class="eyebrow">${ro ? 'ETAPA 1 · CALIFICĂRI' : 'STAGE 1 · REGIONAL QUALIFIER'}</div>
        <h2>${ro ? 'PREGĂTEȘTE-TE' : 'GET READY'}</h2>
        <p>${ro ? 'Intri într-o grupă de 2-6 jucători. Cel mai amuzant răspuns câștigă voturi.' : "You're joining a 2-6 player pod. Your best answer wins votes from another pod."}</p>
      </div>
    `;
    return;
  }

  if (ph === 'STAGE1_WRITING') {
    const ro = isRo();
    const s1 = viewState.stage1 || {};
    const wKey = `S1:${s1.groupId || ''}`;
    if (wKey !== lastWriteKey) {
      lastWriteKey = wKey;
      hintOpen = false;
    }
    if (s1.isBonusJudge) {
      const ch = s1.audienceChallenge;
      if (ch) {
        const picked = ch.picked;
        elStage.innerHTML = `
          <div class="card">
            <div class="eyebrow gold">${ro ? 'BONUS JUDGE · MINI-QUIZ (+$250)' : 'BONUS JUDGE · MINI-QUIZ (+$250)'}</div>
            <h2 class="prompt-title">${escapeHtml(ch.prompt)}</h2>
            <p class="pred-hint">${picked
              ? (ch.correct ? (ro ? '✓ Corect! +$250 bonus!' : '✓ Correct! +$250 bonus!') : `${ro ? 'Răspuns clasic:' : 'Classic answer:'} ${escapeHtml(ch.answer || '')}`)
              : (ro ? 'Ghicește răspunsul clasic cât timp scriu jucătorii:' : 'Guess the classic answer while pods write:')}</p>
            <div class="vote-list">
              ${ch.options.map((opt) => `
                <button type="button" class="choice-btn aud-quiz-btn ${picked === opt ? 'selected' : ''}" data-opt="${escapeHtml(opt)}" ${picked ? 'disabled' : ''}>
                  <span>${escapeHtml(opt)}</span>
                  <span class="check">${picked === opt ? '✓' : ''}</span>
                </button>`).join('')}
            </div>
          </div>
        `;
        if (!picked) {
          for (const btn of elStage.querySelectorAll('.aud-quiz-btn')) {
            btn.addEventListener('click', () => {
              navigator.vibrate?.(10);
              sendMsg('AUDIENCE_GUESS', { choice: btn.dataset.opt });
            });
          }
        }
        return;
      }
      elStage.innerHTML = `
        <div class="card big-status">
          <div class="eyebrow gold">${ro ? 'ARBITRU BONUS' : 'BONUS JUDGE'}</div>
          <h2>${ro ? 'GRUPELE SCRIU' : 'PODS ARE WRITING'}</h2>
          <p>${ro ? 'Așteaptă un moment. Vei vota răspunsurile imediat.' : "Stand by. You'll vote on live pods in just a moment."}</p>
        </div>
      `;
      return;
    }
    if (s1.submitted) {
      elStage.innerHTML = `
        <div class="card big-status">
          <div class="eyebrow" style="color:var(--mint)">${ro ? 'RĂSPUNS TRIMIS ✓' : 'ANSWER LOCKED IN ✓'}</div>
          <h2>${ro ? 'BUNĂ LOVITURĂ!' : 'GREAT SHOT!'}</h2>
          <p>${ro
            ? `Grupa ${escapeHtml(s1.groupId)}: <strong>${s1.submittedCount || 1} / ${s1.groupSize || 5}</strong> gata…`
            : `Pod ${escapeHtml(s1.groupId)}: <strong>${s1.submittedCount || 1} / ${s1.groupSize || 5}</strong> ready…`}</p>
          ${renderHypeBar()}
        </div>
      `;
      bindHypeBar();
      return;
    }
    const prevDraft = document.getElementById('s1-ans')?.value || '';
    if (s1.hintTier) hintOpen = true;
    elStage.innerHTML = `
      <form id="s1-write-form" class="card">
        <div class="eyebrow">${ro ? `RUNDA ${s1.waveNumber || 1} · GRUPA ${escapeHtml(s1.groupId)}` : `WAVE ${s1.waveNumber || 1} · POD ${escapeHtml(s1.groupId)}`}</div>
        <h2 class="prompt-title">${escapeHtml(s1.prompt)}</h2>
        ${renderHintMarkup(s1)}
        <input id="s1-ans" class="text-input" maxlength="64" autocomplete="off" placeholder="${ro ? 'Scrie cel mai amuzant răspuns…' : 'Write your funniest answer…'}" required />
        <div class="char-row"><span>${ro ? 'Doar răspunsuri originale' : 'Original answers only'}</span><span id="s1-cnt">0/64</span></div>
        <div id="inline-err" class="inline-err ${inlineErrorMsg ? '' : 'hidden'}">${escapeHtml(inlineErrorMsg)}</div>
        <button type="submit" class="btn">${ro ? 'TRIMITE RĂSPUNSUL' : 'SUBMIT ANSWER'}</button>
      </form>
    `;
    bindHintToggle();
    const inp = document.getElementById('s1-ans');
    const cnt = document.getElementById('s1-cnt');
    if (prevDraft) {
      inp.value = prevDraft;
      cnt.textContent = `${prevDraft.length}/64`;
    }
    inp.focus({ preventScroll: true });
    inp.addEventListener('input', () => {
      cnt.textContent = `${inp.value.length}/64`;
      document.getElementById('inline-err')?.classList.add('hidden');
    });
    document.getElementById('s1-write-form').addEventListener('submit', (e) => {
      e.preventDefault();
      sendMsg('SUBMIT_ANSWER', { text: inp.value });
    });
    return;
  }

  if (ph === 'STAGE1_VOTING') {
    const ro = isRo();
    const b = viewState.stage1?.ballot;
    if (!b) {
      elStage.innerHTML = `<div class="card big-status"><h2>${ro ? 'VOTARE LIVE' : 'VOTING LIVE'}</h2><p>${ro ? 'Așteptăm grupele active…' : 'Waiting on active pods…'}</p></div>`;
      return;
    }
    elStage.innerHTML = `
      <div class="card">
        <div class="eyebrow pink">${b.isBonusJudge ? (ro ? 'VOT ARBITRU BONUS' : 'BONUS JUDGE BALLOT') : (ro ? `VOTEAZĂ GRUPA ${escapeHtml(b.groupId)}` : `CROSS-POD VOTE · ${escapeHtml(b.groupId)}`)}</div>
        <h2 class="prompt-title">${escapeHtml(b.prompt)}</h2>
        <div class="vote-list">
          ${b.options
            .map(
              (o) => `
              <button type="button" class="choice-btn ${b.votedEntryId === o.id ? 'selected' : ''}" data-eid="${escapeHtml(o.id)}">
                <span>${escapeHtml(o.text)}</span>
                <span class="check">${b.votedEntryId === o.id ? '✓' : ''}</span>
              </button>`
            )
            .join('')}
        </div>
      </div>
    `;
    for (const btn of elStage.querySelectorAll('.choice-btn')) {
      btn.addEventListener('click', () => {
        navigator.vibrate?.(10);
        sendMsg('CAST_VOTE', { entryId: btn.dataset.eid });
      });
    }
    return;
  }

  if (ph === 'STAGE1_RESULTS') {
    const ro = isRo();
    const r = viewState.stage1 || {};
    elStage.innerHTML = `
      <div class="card big-status">
        <span class="stage-cue">${ICONS.tv}${ro ? 'OCHII PE ECRAN' : 'EYES ON TV'}</span>
        <div class="eyebrow ${r.advanced ? '' : 'pink'}">${ro ? `REZULTATE RUNDA ${r.waveNumber || 1}` : `WAVE ${r.waveNumber || 1} RESULTS`}</div>
        <h2>${r.advanced ? (ro ? 'TE-AI CALIFICAT!' : 'YOU ADVANCED!') : (ro ? 'PROMOVAT PUBLIC VIP!' : 'AUDIENCE VIP!')}</h2>
        <p>${r.advanced
          ? `+$${r.delta || 0}! ${r.stage2Ready ? (ro ? 'Bine ai venit în Finala Mare!' : 'Welcome to the Big-Screen Main Bracket!') : (ro ? 'Pregătește-te pentru runda următoare!' : 'Get ready for the next qualifier wave!')}`
          : (ro ? 'Votul tău decide duelurile din Finală ȘI pariezi pe bani bonus!' : 'You are now a VIP Audience Judge with weighted votes AND Prediction Zone cash bets!')}</p>
      </div>
    `;
    return;
  }

  if (ph === 'STAGE2_TRANSITION') {
    const ro = isRo();
    elStage.innerHTML = `
      <div class="card big-status">
        <span class="stage-cue">${ICONS.tv}${ro ? 'OCHII PE ECRAN' : 'EYES ON TV'}</span>
        <div class="eyebrow gold">${ro ? 'ETAPA 2 · FINALA MARE' : 'STAGE 2 · MAIN BRACKET'}</div>
        <h2>${p.role === 'FINALIST' ? (ro ? 'EȘTI ÎN FINALĂ!' : 'YOU MADE FINALS!') : (ro ? 'PUTEREA PUBLICULUI!' : 'AUDIENCE POWER!')}</h2>
        <p>${p.role === 'FINALIST'
          ? (ro ? 'Ochii pe ecranul mare. Începe turneul.' : 'Eyes on the Big Screen. Main bracket begins.')
          : (ro ? 'Voturile tale pot răsturna duelurile + câștigi bani la Pariuri!' : 'Your votes sway matchups AND Prediction Zone wins real cash!')}</p>
      </div>
    `;
    return;
  }

  if (ph === 'STAGE2_WRITING') {
    const ro = isRo();
    const s2 = viewState.stage2 || {};
    const wKey2 = `S2:${s2.bracketName || ''}:${s2.pendingSlots || 0}`;
    if (wKey2 !== lastWriteKey) {
      lastWriteKey = wKey2;
      hintOpen = false;
    }
    if (!s2.isContestant || s2.pendingSlots === 0) {
      const ch = s2.audienceChallenge;
      if (!s2.isContestant && ch) {
        const picked = ch.picked;
        elStage.innerHTML = `
          <div class="card">
            <div class="eyebrow gold">VIP WARM-UP · +$250</div>
            <h2 class="prompt-title">${escapeHtml(ch.prompt)}</h2>
            <p class="pred-hint">${picked
              ? (ch.correct ? (ro ? '✓ Corect! +$250 bonus!' : '✓ Correct! +$250 bonus!') : `${ro ? 'Răspuns clasic:' : 'Classic answer:'} ${escapeHtml(ch.answer || '')}`)
              : (ro ? 'Ghicește răspunsul clasic cât timp scriu finaliștii:' : 'Guess the classic answer while finalists write:')}</p>
            <div class="vote-list">
              ${ch.options.map((opt) => `
                <button type="button" class="choice-btn aud-quiz-btn ${picked === opt ? 'selected' : ''}" data-opt="${escapeHtml(opt)}" ${picked ? 'disabled' : ''}>
                  <span>${escapeHtml(opt)}</span>
                  <span class="check">${picked === opt ? '✓' : ''}</span>
                </button>`).join('')}
            </div>
            ${renderHypeBar()}
          </div>
        `;
        if (!picked) {
          for (const btn of elStage.querySelectorAll('.aud-quiz-btn')) {
            btn.addEventListener('click', () => {
              navigator.vibrate?.(10);
              sendMsg('AUDIENCE_GUESS', { choice: btn.dataset.opt });
            });
          }
        }
        bindHypeBar();
        return;
      }
      elStage.innerHTML = `
        <div class="card big-status">
          <div class="eyebrow">${escapeHtml(s2.bracketName || 'BRACKET')}</div>
          <h2>${s2.isContestant ? (ro ? 'RĂSPUNS BLOCAT ✓' : 'ENTRY LOCKED ✓') : (ro ? 'PUBLIC VIP' : 'AUDIENCE STANDBY')}</h2>
          <p>${s2.isContestant ? (ro ? 'Așteptăm ceilalți finaliști…' : 'Waiting for the remaining finalists…') : (ro ? 'Finaliștii scriu răspunsurile. Pregătește-te pentru Zona de Pariuri!' : 'Finalists are writing their entries. Get ready to bet in the Prediction Zone!')}</p>
          ${renderHypeBar()}
        </div>
      `;
      bindHypeBar();
      return;
    }
    const prevDraft2 = document.getElementById('s2-ans')?.value || '';
    if (s2.hintTier) hintOpen = true;
    elStage.innerHTML = `
      <form id="s2-write-form" class="card">
        <div class="eyebrow gold">${escapeHtml(s2.bracketName)} · FINALIST</div>
        <h2 class="prompt-title">${escapeHtml(s2.prompt)}</h2>
        ${renderHintMarkup(s2)}
        <input id="s2-ans" class="text-input" maxlength="64" autocomplete="off" placeholder="${ro ? 'Scrie un răspuns de campion…' : 'Write a champion-worthy answer…'}" required />
        <div class="char-row"><span>${s2.pendingSlots} ${ro ? 'răspuns rămas' : 'entry remaining'}</span><span id="s2-cnt">0/64</span></div>
        <div id="inline-err" class="inline-err ${inlineErrorMsg ? '' : 'hidden'}">${escapeHtml(inlineErrorMsg)}</div>
        <button type="submit" class="btn gold">${ro ? 'BLOCHEAZĂ RĂSPUNSUL' : 'LOCK IN ENTRY'}</button>
      </form>
    `;
    bindHintToggle();
    const inp = document.getElementById('s2-ans');
    const cnt = document.getElementById('s2-cnt');
    if (prevDraft2) {
      inp.value = prevDraft2;
      cnt.textContent = `${prevDraft2.length}/64`;
    }
    inp.focus({ preventScroll: true });
    inp.addEventListener('input', () => {
      cnt.textContent = `${inp.value.length}/64`;
      document.getElementById('inline-err')?.classList.add('hidden');
    });
    document.getElementById('s2-write-form').addEventListener('submit', (e) => {
      e.preventDefault();
      sendMsg('SUBMIT_ANSWER', { text: inp.value });
    });
    return;
  }

  if (ph === 'STAGE2_PREDICT') {
    const ro = isRo();
    const s2 = viewState.stage2 || {};
    const contenders = s2.contenders || [];
    const twoCol = contenders.length > 8;
    elStage.innerHTML = `
      <div class="card pred-card">
        <div class="eyebrow gold"><img class="eyebrow-coin" src="/assets/sprites/ui/icon_1.webp" alt="" /> ${ro ? 'ZONA DE PARIURI · PARIAZĂ ȘI CÂȘTIGĂ' : 'PREDICTION ZONE · BET TO WIN'}</div>
        <h2 class="prompt-title">${ro ? `Alege cine câștigă ${escapeHtml(s2.bracketName)}:` : `Pick who wins ${escapeHtml(s2.bracketName)}:`}</h2>
        ${twoCol ? `<div class="pred-hint">${contenders.length} ${ro ? 'concurenți · alege favoritul' : 'contenders · tap your pick'}</div>` : ''}
        <div class="vote-list ${twoCol ? 'two-col' : ''}">
          ${contenders
            .map(
              (c) => `
              <button type="button" class="choice-btn ${s2.pickedEntryId === c.id ? 'selected' : ''}" data-eid="${escapeHtml(c.id)}">
                <span>${escapeHtml(c.text)}</span>
                ${c.isOwn ? `<span class="own-tag">${ro ? 'AL TĂU' : 'YOURS'}</span>` : ''}
                <span class="check">${s2.pickedEntryId === c.id ? '✓' : ''}</span>
              </button>`
            )
            .join('')}
        </div>
      </div>
    `;
    for (const btn of elStage.querySelectorAll('.choice-btn')) {
      btn.addEventListener('click', () => {
        navigator.vibrate?.(12);
        sendMsg('PREDICT_PICK', { entryId: btn.dataset.eid });
      });
    }
    return;
  }

  if (ph === 'STAGE2_TWIST_REVEAL' || ph === 'STAGE2_MATCHUP_INTRO') {
    const ro = isRo();
    elStage.innerHTML = `
      <div class="card big-status">
        <span class="stage-cue">${ICONS.tv}${ro ? 'OCHII PE ECRAN' : 'EYES ON THE BIG SCREEN'}</span>
        <h2>${ph === 'STAGE2_TWIST_REVEAL' ? (ro ? 'SURPRIZĂ ÎN BRACKET!' : 'BLIND TWIST REVEAL!') : (ro ? 'URMĂTORUL DUEL' : 'NEXT MATCHUP')}</h2>
        <p>${ro ? 'Urmărește ecranul mare înainte să înceapă votul…' : 'Check the main display before voting opens…'}</p>
        ${renderHypeBar()}
      </div>
    `;
    bindHypeBar();
    return;
  }

  if (ph === 'STAGE2_MATCHUP_VOTE' || ph === 'STAGE2_OVERTIME') {
    const ro = isRo();
    const s2 = viewState.stage2 || {};
    const isOt = ph === 'STAGE2_OVERTIME';
    if (!s2.canVote) {
      elStage.innerHTML = `
        <div class="card big-status">
          <div class="eyebrow pink">${escapeHtml(s2.roundName)}</div>
          <h2>${ro ? 'RĂSPUNSUL TĂU SE DUELEAZĂ!' : 'YOUR ANSWER IS BATTLING!'}</h2>
          <p>${ro ? 'Răbdare. Nu poți vota în propriul tău duel.' : "Sit tight. You can't vote on your own matchup."}</p>
          ${renderHypeBar()}
        </div>
      `;
      bindHypeBar();
      return;
    }
    elStage.innerHTML = `
      <div class="card">
        <div class="eyebrow ${isOt ? 'pink' : ''}">${isOt ? (ro ? 'PRELUNGIRI' : 'OVERTIME TIEBREAKER') : `${escapeHtml(s2.roundName)} · ${s2.isAudience ? (ro ? 'VOT PUBLIC VIP' : 'AUDIENCE VOTE') : (ro ? 'VOT FINALIST' : 'PLAYER VOTE')}`}</div>
        <h2 class="prompt-title">${escapeHtml(s2.prompt)}</h2>
        ${!isOt && s2.lockIn ? `<div class="lockin-banner">${ICONS.lock}${ro ? 'TOȚI AU VOTAT · SE BLOCHEAZĂ ÎN 3s' : 'ALL VOTED · LOCKING IN 3s'}</div>` : ''}
        ${isOt ? `<div id="ot-hint" class="ot-tap-hint">${otTotalTaps > 0 ? `+${otTotalTaps} ${ro ? 'APĂSĂRI · CONTINUĂ' : 'TAPS SENT · KEEP MASHING'}` : (ro ? 'APASĂ RAPID PENTRU FAVORIT' : 'TAP RAPIDLY FOR YOUR PICK')}</div>` : ''}
        <div class="vs-grid">
          <button type="button" id="btn-vote-left" class="vs-btn left ${!isOt && s2.votedSide === 'left' ? 'selected' : ''}">
            <span class="vs-side-tag">${ro ? 'PARTEA ROZ' : 'PINK SIDE'}</span>
            <div>${escapeHtml(s2.left?.text)}</div>
            ${!isOt && s2.votedSide === 'left' ? `<span class="vs-voted-pill">${ro ? 'VOTAT ✓' : 'LOCKED IN ✓'}</span>` : ''}
          </button>
          <div class="vs-divider">VS</div>
          <button type="button" id="btn-vote-right" class="vs-btn right ${!isOt && s2.votedSide === 'right' ? 'selected' : ''}">
            <span class="vs-side-tag">${ro ? 'PARTEA CYAN' : 'CYAN SIDE'}</span>
            <div>${escapeHtml(s2.right?.text)}</div>
            ${!isOt && s2.votedSide === 'right' ? `<span class="vs-voted-pill">${ro ? 'VOTAT ✓' : 'LOCKED IN ✓'}</span>` : ''}
          </button>
        </div>
      </div>
    `;
    const fireVote = (side, btnEl) => {
      navigator.vibrate?.(10);
      if (isOt) {
        otBatch[side]++;
        otTotalTaps++;
        if (btnEl) {
          const pop = document.createElement('span');
          pop.className = 'tap-burst';
          pop.textContent = '+1';
          btnEl.appendChild(pop);
          setTimeout(() => pop.remove(), 440);
        }
        const h = document.getElementById('ot-hint');
        if (h) h.textContent = `+${otTotalTaps} ${ro ? 'APĂSĂRI · CONTINUĂ' : 'TAPS SENT · KEEP MASHING'}`;
        if (!otFlushTimer) {
          otFlushTimer = setTimeout(() => {
            otFlushTimer = null;
            for (const sd of ['left', 'right']) {
              if (otBatch[sd] > 0) {
                sendMsg('OVERTIME_TAP', { side: sd, count: otBatch[sd] });
                otBatch[sd] = 0;
              }
            }
          }, 100);
        }
      } else {
        sendMsg('CAST_VOTE', { side });
      }
    };
    const btnL = document.getElementById('btn-vote-left');
    const btnR = document.getElementById('btn-vote-right');
    btnL?.addEventListener('click', () => fireVote('left', btnL));
    btnR?.addEventListener('click', () => fireVote('right', btnR));
    return;
  }

  if (ph === 'STAGE2_MATCHUP_RESULT' || ph === 'STAGE2_SCOREBOARD') {
    const ro = isRo();
    const lr = viewState.stage2?.lastResult;
    const pills = [];
    if (lr?.wonMatchup) {
      pills.push(`<div class="result-pill">${ICONS.trophy}${ro ? 'AI CÂȘTIGAT DUELUL' : 'YOU WON THE MATCHUP'} +$${lr.pointsEarned}</div>`);
    } else if (lr?.lostMatchup) {
      pills.push(`<div class="eyebrow pink" style="margin-top:8px">${ro ? 'ELIMINAT ÎN ACEST DUEL' : 'KNOCKED OUT THIS ROUND'}</div>`);
    }
    if (lr?.predictionHit) {
      pills.push(`<div class="result-pill pred">${ICONS.coin}${ro ? 'PARIU CÂȘTIGAT' : 'PREDICTION HIT'} +$${lr.predictionBonus}</div>`);
    }
    elStage.innerHTML = `
      <div class="card big-status">
        <div class="eyebrow gold">${ph === 'STAGE2_SCOREBOARD' ? (ro ? 'CLASAMENT' : 'STANDINGS') : (ro ? 'CÂȘTIGĂTOR DECIS' : 'WINNER CROWNED')}</div>
        <h2>${lr?.wonMatchup ? (ro ? 'BRAVO!' : 'VICTORY!') : (ro ? 'OCHII PE ECRAN!' : 'EYES UP!')}</h2>
        ${pills.join('')}
        <p style="margin-top:12px">${ro ? 'Scorul tău:' : 'Your Score:'} <strong style="color:#FFEB00;font-size:1.45rem">$${p.score}</strong></p>
        ${renderHypeBar()}
      </div>
    `;
    bindHypeBar();
    return;
  }

  if (ph === 'END_GAME') {
    const ro = isRo();
    elStage.innerHTML = `
      <div class="card big-status">
        <img class="status-av ${av.isSelfie ? 'is-selfie' : ''}" src="${av.src}" alt="" />
        <div class="eyebrow gold">${ro ? 'TURNEU ÎNCHEIAT' : 'TOURNAMENT COMPLETE'}</div>
        <h2>${ro ? `FELICITĂRI, ${escapeHtml(p.name)}!` : `GREAT GAME, ${escapeHtml(p.name)}!`}</h2>
        <p>${ro ? 'Scor Final:' : 'Final Score:'} <strong style="color:#FFEB00;font-size:1.55rem">$${p.score}</strong></p>
        ${p.isVip ? `<button type="button" id="btn-vip-play-again" class="btn gold" style="margin-top:16px">${ICONS.refresh}${ro ? 'JOACĂ DIN NOU (ACEIAȘI JUCĂTORI)' : 'PLAY AGAIN (SAME PLAYERS)'}</button>` : ''}
      </div>
    `;
    document.getElementById('btn-vip-play-again')?.addEventListener('click', () => {
      sendMsg('HOST_COMMAND', { cmd: 'PLAY_AGAIN' });
    });
  }
}

window.addEventListener('pagehide', () => {
  if (ws && ws.readyState === 1) {
    try { ws.close(1000, 'pagehide'); } catch {}
  }
});

// ?demo: the tutorial drives this page with recorded server messages via postMessage instead of a live socket
if (new URLSearchParams(location.search).has('demo')) {
  session = null;
  window.addEventListener('message', (e) => { if (e.origin === location.origin && e.data?.t) handleServerMsg(e.data); });
  render();
} else {
  render();
  if (session?.token && session?.roomCode) connectWs();
}
