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
const elTimerTrack = document.getElementById('timer-track');
const elTimerFill = document.getElementById('timer-fill');
const elStage = document.getElementById('stage');
const elToast = document.getElementById('toast');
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
    showToast('Could not read photo — try another shot.');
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
        if (typeof msg.d.paused === 'boolean') viewState.paused = msg.d.paused;
      }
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
      if (msg.d.code === 'WRONG_ROOM' || msg.d.code === 'KICKED') {
        localStorage.removeItem(STORE_KEY);
        session = null;
        viewState = null;
        localSelfiePreview = null;
        render();
      }
    }
  });

  ws.addEventListener('close', () => {
    elHudConn.classList.add('reconnecting');
    if (session?.token) scheduleReconnect();
  });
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
    elTimerTrack.classList.add('hidden');
    return;
  }
  elTimerTrack.classList.remove('hidden');
  const rem = Math.max(0, viewState.phaseEndsAt - Date.now());
  const pct = Math.max(0, Math.min(100, (rem / Math.max(1000, phaseTotalMs)) * 100));
  elTimerFill.style.width = `${pct}%`;
  elTimerFill.classList.toggle('urgent', pct <= 22);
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
  render();
}

function renderHintMarkup(hint) {
  if (!hint) return '';
  return `
    <div class="hint-wrap">
      <button type="button" id="btn-hint-toggle" class="hint-toggle ${hintOpen ? 'open' : ''}">
        ${hintOpen ? '🙈 ASCUNDE INDICIUL' : '💡 VEZI INDICIU'}
      </button>
      <div id="hint-box" class="hint-box ${hintOpen ? '' : 'hidden'}">
        <strong>Indiciu (răspuns clasic):</strong> ${escapeHtml(hint)}
      </div>
    </div>
  `;
}

function bindHintToggle() {
  const btn = document.getElementById('btn-hint-toggle');
  const box = document.getElementById('hint-box');
  if (!btn || !box) return;
  btn.addEventListener('click', () => {
    hintOpen = !hintOpen;
    navigator.vibrate?.(8);
    btn.classList.toggle('open', hintOpen);
    btn.textContent = hintOpen ? '🙈 ASCUNDE INDICIUL' : '💡 VEZI INDICIU';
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
  const params = new URLSearchParams(location.search);
  const preRoom = (params.get('room') || '').toUpperCase().slice(0, 4);
  elStage.innerHTML = `
    <div class="logo-lockup">
      <img class="logo-lines" src="/assets/sprites/ui/logo_main.webp" alt="" />
      <img class="logo-wordmark" src="/assets/sprites/ui/vip_banner.webp" alt="BRACKETEERING" />
    </div>
    <form id="join-form" class="card">
      <div class="eyebrow">ENTER THE TOURNAMENT</div>
      <label class="field-label" for="inp-room">Room Code</label>
      <input id="inp-room" class="text-input room-input" maxlength="4" autocomplete="off" value="${escapeHtml(preRoom)}" placeholder="ABCD" required />
      <label class="field-label" for="inp-name">Your Name</label>
      <input id="inp-name" class="text-input" maxlength="14" autocomplete="off" placeholder="MAX 14 CHARS" required />
      <button type="submit" class="btn">JOIN ARENA</button>
    </form>
  `;
  document.getElementById('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const roomCode = document.getElementById('inp-room').value.trim().toUpperCase();
    const name = document.getElementById('inp-name').value.trim().toUpperCase();
    if (roomCode.length !== 4 || !name) return showToast('Enter a 4-letter room code and name.');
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
    const curIdx = p.avatarIndex ?? 0;
    const caption = av.isSelfie ? 'CUSTOM SELFIE AVATAR' : `BOT #${String(curIdx + 1).padStart(2, '0')} · ${BOT_NAMES[curIdx] || 'CHALLENGER'}`;
    const stripHtml = Array.from({ length: 16 }, (_, i) => `
      <button type="button" class="av-chip ${!av.isSelfie && curIdx === i ? 'active' : ''}" data-idx="${i}" aria-label="Character ${i + 1}">
        <img src="/assets/sprites/avatars/avatar_${i}_sq.webp" alt="" />
      </button>
    `).join('');

    elStage.innerHTML = `
      <div class="card avatar-studio">
        <div class="eyebrow">LOBBY · CUSTOMIZE YOUR AVATAR</div>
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
          <button type="button" id="btn-selfie" class="btn cyan">${av.isSelfie ? '📷 RETAKE SELFIE' : '📷 TAKE A SELFIE'}</button>
          ${av.isSelfie ? '<button type="button" id="btn-use-bot" class="btn ghost">USE BOT CHARACTER</button>' : ''}
        </div>

        ${p.isVip
          ? '<button type="button" id="btn-vip-start" class="btn gold">EVERYBODY\'S IN — START GAME</button>'
          : '<p style="margin:12px 0 0;color:var(--muted);font-size:0.96rem">Watch the Big Screen — waiting for Host or VIP to start!</p>'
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
    elStage.innerHTML = `
      <div class="card big-status">
        <div class="eyebrow">STAGE 1 · REGIONAL QUALIFIER</div>
        <h2>GET READY!</h2>
        <p>You're joining a 2–6 player pod. Your best answer wins votes from another pod!</p>
      </div>
    `;
    return;
  }

  if (ph === 'STAGE1_WRITING') {
    const s1 = viewState.stage1 || {};
    if (s1.isBonusJudge) {
      elStage.innerHTML = `
        <div class="card big-status">
          <div class="eyebrow gold">BONUS JUDGE</div>
          <h2>PODS ARE WRITING</h2>
          <p>Stand by — you'll vote on live pods in just a moment!</p>
        </div>
      `;
      return;
    }
    if (s1.submitted) {
      elStage.innerHTML = `
        <div class="card big-status">
          <div class="eyebrow" style="color:var(--mint)">ANSWER LOCKED IN ✓</div>
          <h2>GREAT SHOT!</h2>
          <p>Waiting for your podmates (${escapeHtml(s1.groupId)}) to finish typing…</p>
        </div>
      `;
      return;
    }
    elStage.innerHTML = `
      <form id="s1-write-form" class="card">
        <div class="eyebrow">WAVE ${s1.waveNumber || 1} · POD ${escapeHtml(s1.groupId)}</div>
        <h2 class="prompt-title">${escapeHtml(s1.prompt)}</h2>
        ${renderHintMarkup(s1.hint)}
        <input id="s1-ans" class="text-input" maxlength="64" autocomplete="off" placeholder="Write your funniest answer…" required />
        <div class="char-row"><span>Original answers only</span><span id="s1-cnt">0/64</span></div>
        <div id="inline-err" class="inline-err ${inlineErrorMsg ? '' : 'hidden'}">${escapeHtml(inlineErrorMsg)}</div>
        <button type="submit" class="btn">SUBMIT ANSWER</button>
      </form>
    `;
    bindHintToggle();
    const inp = document.getElementById('s1-ans');
    const cnt = document.getElementById('s1-cnt');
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
    const b = viewState.stage1?.ballot;
    if (!b) {
      elStage.innerHTML = `<div class="card big-status"><h2>VOTING LIVE</h2><p>Waiting on active pods…</p></div>`;
      return;
    }
    elStage.innerHTML = `
      <div class="card">
        <div class="eyebrow pink">${b.isBonusJudge ? 'BONUS JUDGE BALLOT' : `CROSS-POD VOTE · ${escapeHtml(b.groupId)}`}</div>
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
    const r = viewState.stage1 || {};
    elStage.innerHTML = `
      <div class="card big-status">
        <div class="eyebrow ${r.advanced ? '' : 'pink'}">WAVE ${r.waveNumber || 1} RESULTS</div>
        <h2>${r.advanced ? 'YOU ADVANCED!' : 'AUDIENCE VIP!'}</h2>
        <p>${r.advanced
          ? `+$${r.delta || 0}! ${r.stage2Ready ? 'Welcome to the Big-Screen Main Bracket!' : 'Get ready for the next qualifier wave!'}`
          : 'You are now a VIP Audience Judge with weighted votes AND Prediction Zone cash bets!'}</p>
      </div>
    `;
    return;
  }

  if (ph === 'STAGE2_TRANSITION') {
    elStage.innerHTML = `
      <div class="card big-status">
        <div class="eyebrow gold">STAGE 2 · MAIN BRACKET</div>
        <h2>${p.role === 'FINALIST' ? 'YOU MADE FINALS!' : 'AUDIENCE POWER!'}</h2>
        <p>${p.role === 'FINALIST' ? 'Eyes on the Big Screen — main bracket begins!' : 'Your votes steer matchups AND Prediction Zone wins real cash!'}</p>
      </div>
    `;
    return;
  }

  if (ph === 'STAGE2_WRITING') {
    const s2 = viewState.stage2 || {};
    if (!s2.isContestant || s2.pendingSlots === 0) {
      elStage.innerHTML = `
        <div class="card big-status">
          <div class="eyebrow">${escapeHtml(s2.bracketName || 'BRACKET')}</div>
          <h2>${s2.isContestant ? 'ENTRY LOCKED ✓' : 'AUDIENCE STANDBY'}</h2>
          <p>${s2.isContestant ? 'Waiting for the remaining finalists…' : 'Finalists are writing their entries. Get ready to bet in the Prediction Zone!'}</p>
        </div>
      `;
      return;
    }
    elStage.innerHTML = `
      <form id="s2-write-form" class="card">
        <div class="eyebrow gold">${escapeHtml(s2.bracketName)} · FINALIST</div>
        <h2 class="prompt-title">${escapeHtml(s2.prompt)}</h2>
        ${renderHintMarkup(s2.hint)}
        <input id="s2-ans" class="text-input" maxlength="64" autocomplete="off" placeholder="Write a champion-worthy answer…" required />
        <div class="char-row"><span>${s2.pendingSlots} entry remaining</span><span id="s2-cnt">0/64</span></div>
        <div id="inline-err" class="inline-err ${inlineErrorMsg ? '' : 'hidden'}">${escapeHtml(inlineErrorMsg)}</div>
        <button type="submit" class="btn gold">LOCK IN ENTRY</button>
      </form>
    `;
    bindHintToggle();
    const inp = document.getElementById('s2-ans');
    const cnt = document.getElementById('s2-cnt');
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
    const s2 = viewState.stage2 || {};
    elStage.innerHTML = `
      <div class="card pred-card">
        <div class="eyebrow gold"><img class="eyebrow-coin" src="/assets/sprites/ui/icon_1.webp" alt="" /> PREDICTION ZONE · BET TO WIN</div>
        <h2 class="prompt-title">Pick who wins ${escapeHtml(s2.bracketName)}:</h2>
        <div class="vote-list">
          ${(s2.contenders || [])
            .map(
              (c) => `
              <button type="button" class="choice-btn ${s2.pickedEntryId === c.id ? 'selected' : ''}" data-eid="${escapeHtml(c.id)}">
                <span>${escapeHtml(c.text)}</span>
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
    elStage.innerHTML = `
      <div class="card big-status">
        <div class="eyebrow gold">EYES ON THE BIG SCREEN!</div>
        <h2>${ph === 'STAGE2_TWIST_REVEAL' ? 'BLIND TWIST REVEAL!' : 'NEXT MATCHUP'}</h2>
        <p>Check the main display before voting opens…</p>
      </div>
    `;
    return;
  }

  if (ph === 'STAGE2_MATCHUP_VOTE' || ph === 'STAGE2_OVERTIME') {
    const s2 = viewState.stage2 || {};
    const isOt = ph === 'STAGE2_OVERTIME';
    if (!s2.canVote) {
      elStage.innerHTML = `
        <div class="card big-status">
          <div class="eyebrow pink">${escapeHtml(s2.roundName)}</div>
          <h2>YOUR ANSWER IS BATTLING!</h2>
          <p>Sit tight — you can't vote on your own matchup!</p>
        </div>
      `;
      return;
    }
    elStage.innerHTML = `
      <div class="card">
        <div class="eyebrow ${isOt ? 'pink' : ''}">${isOt ? 'OVERTIME TIEBREAKER!!' : `${escapeHtml(s2.roundName)} · ${s2.isAudience ? 'AUDIENCE VOTE' : 'PLAYER VOTE'}`}</div>
        <h2 class="prompt-title">${escapeHtml(s2.prompt)}</h2>
        ${isOt ? `<div id="ot-hint" class="ot-tap-hint">${otTotalTaps > 0 ? `+${otTotalTaps} TAPS SENT! KEEP MASHING!` : 'TAP RAPIDLY FOR YOUR PICK!'}</div>` : ''}
        <div class="vs-grid">
          <button type="button" id="btn-vote-left" class="vs-btn left ${!isOt && s2.votedSide === 'left' ? 'selected' : ''}">
            <span class="vs-side-tag">PINK SIDE</span>
            <div>${escapeHtml(s2.left?.text)}</div>
            ${!isOt && s2.votedSide === 'left' ? '<span class="vs-voted-pill">LOCKED IN ✓</span>' : ''}
          </button>
          <div class="vs-divider">VS</div>
          <button type="button" id="btn-vote-right" class="vs-btn right ${!isOt && s2.votedSide === 'right' ? 'selected' : ''}">
            <span class="vs-side-tag">CYAN SIDE</span>
            <div>${escapeHtml(s2.right?.text)}</div>
            ${!isOt && s2.votedSide === 'right' ? '<span class="vs-voted-pill">LOCKED IN ✓</span>' : ''}
          </button>
        </div>
      </div>
    `;
    const fireVote = (side) => {
      navigator.vibrate?.(10);
      if (isOt) {
        otBatch[side]++;
        otTotalTaps++;
        const h = document.getElementById('ot-hint');
        if (h) h.textContent = `+${otTotalTaps} TAPS SENT! KEEP MASHING!`;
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
    document.getElementById('btn-vote-left')?.addEventListener('click', () => fireVote('left'));
    document.getElementById('btn-vote-right')?.addEventListener('click', () => fireVote('right'));
    return;
  }

  if (ph === 'STAGE2_MATCHUP_RESULT' || ph === 'STAGE2_SCOREBOARD') {
    elStage.innerHTML = `
      <div class="card big-status">
        <div class="eyebrow gold">${ph === 'STAGE2_SCOREBOARD' ? 'STANDINGS' : 'WINNER CROWNED'}</div>
        <h2>EYES UP!</h2>
        <p>Your Score: <strong style="color:#FFEB00;font-size:1.45rem">$${p.score}</strong></p>
      </div>
    `;
    return;
  }

  if (ph === 'END_GAME') {
    elStage.innerHTML = `
      <div class="card big-status">
        <img class="status-av ${av.isSelfie ? 'is-selfie' : ''}" src="${av.src}" alt="" />
        <div class="eyebrow gold">TOURNAMENT COMPLETE</div>
        <h2>GREAT GAME, ${escapeHtml(p.name)}!</h2>
        <p>Final Score: <strong style="color:#FFEB00;font-size:1.55rem">$${p.score}</strong></p>
      </div>
    `;
  }
}

render();
if (session?.token && session?.roomCode) {
  connectWs();
}
