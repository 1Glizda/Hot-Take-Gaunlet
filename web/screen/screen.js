import { mixer } from './audio.js';
import { renderBracketTree } from './bracket.js';
import { triggerBurst, triggerClash, setBackdropSpeed, setBackdropMood } from './backdrop.js';

const tvFrame = document.getElementById('tv-frame');
const btnAudio = document.getElementById('btn-audio');
const btnFs = document.getElementById('btn-fs');
const btnTutorial = document.getElementById('btn-tutorial');
const tutorialOverlay = document.getElementById('tutorial-overlay');
const tutorialFrame = document.getElementById('tutorial-frame');
const btnCloseTutorial = document.getElementById('btn-close-tutorial');
const pauseVeil = document.getElementById('pause-veil');
const hypeLayer = document.getElementById('hype-layer');
const warpLayer = document.getElementById('warp-layer');
const seamSpark = document.getElementById('seam-spark');
const seamBolt = document.getElementById('seam-bolt');
const scanlineFx = document.getElementById('scanline-fx');
const starburstFx = document.getElementById('starburst-fx');

let ws = null;
let state = null;
let lastPhase = null;
let lastPlayersCount = 0;
let lastTickSecond = -1;
let lastMatchupId = null;
let lastQrJoinUrl = '';
let lastLeftPct = 50;
let lastTotalVotes = 0;
let displayedLeftPct = 50;
let pctRafId = null;

function animatePctReadouts(targetLp) {
  if (pctRafId) cancelAnimationFrame(pctRafId);
  const startLp = displayedLeftPct;
  const startTime = performance.now();
  const dur = 180;
  const elL = document.getElementById('m-votes-left');
  const elR = document.getElementById('m-votes-right');
  const step = (now) => {
    const t = Math.min(1, (now - startTime) / dur);
    const eased = 1 - Math.pow(1 - t, 3);
    const cur = Math.round(startLp + (targetLp - startLp) * eased);
    displayedLeftPct = cur;
    if (elL) elL.textContent = `${cur}%`;
    if (elR) elR.textContent = `${100 - cur}%`;
    if (t < 1) pctRafId = requestAnimationFrame(step);
    else pctRafId = null;
  };
  pctRafId = requestAnimationFrame(step);
}

function fitFrame() {
  const vw = window.visualViewport?.width || window.innerWidth;
  const vh = window.visualViewport?.height || window.innerHeight;
  if (vw >= 960 && vh >= 560) {
    tvFrame.style.width = `${vw}px`;
    tvFrame.style.height = `${vh}px`;
    tvFrame.style.transform = 'none';
  } else {
    tvFrame.style.width = '1280px';
    tvFrame.style.height = '720px';
    const scale = Math.min(vw / 1280, vh / 720);
    tvFrame.style.transform = `scale(${scale.toFixed(4)})`;
  }
}
window.addEventListener('resize', fitFrame);
window.addEventListener('orientationchange', fitFrame);
window.visualViewport?.addEventListener('resize', fitFrame);
fitFrame();

// Preload sprite animation sequences once so rapid frame cycling never triggers aborted fetches
const PRELOAD_FX = [
  ...Array.from({ length: 14 }, (_, i) => `/assets/sprites/ui/icon_${i}.webp`),
  ...Array.from({ length: 4 }, (_, i) => `/assets/sprites/ui/warp_${i}.webp`),
  ...Array.from({ length: 4 }, (_, i) => `/assets/sprites/ui/bolt_${i}.webp`),
  ...Array.from({ length: 3 }, (_, i) => `/assets/sprites/ui/spark_${i}.webp`),
];
let fxReadyCount = 0;
const preloadedImgs = PRELOAD_FX.map((src) => {
  const img = new Image();
  img.onload = img.onerror = () => { fxReadyCount++; };
  img.src = src;
  return img;
});

const PHASE_LABELS_EN = {
  LOBBY: 'LOBBY',
  STAGE1_INTRO: 'STAGE 1 · INTRO',
  STAGE1_WRITING: 'STAGE 1 · WRITING',
  STAGE1_VOTING: 'STAGE 1 · VOTING',
  STAGE1_RESULTS: 'STAGE 1 · RESULTS',
  STAGE2_TRANSITION: 'MAIN BRACKET',
  STAGE2_WRITING: 'STAGE 2 · WRITING',
  STAGE2_PREDICT: 'PREDICTION ZONE',
  STAGE2_TWIST_REVEAL: 'BLIND TWIST!',
  STAGE2_MATCHUP_INTRO: 'NEXT MATCHUP',
  STAGE2_MATCHUP_VOTE: 'VOTE NOW!',
  STAGE2_OVERTIME: 'OVERTIME!!',
  STAGE2_MATCHUP_RESULT: 'WINNER!',
  STAGE2_SCOREBOARD: 'SCORES',
  END_GAME: 'CHAMPION!',
};

const PHASE_LABELS_RO = {
  LOBBY: 'LOBBY',
  STAGE1_INTRO: 'ETAPA 1 · INTRO',
  STAGE1_WRITING: 'ETAPA 1 · SCRIERE',
  STAGE1_VOTING: 'ETAPA 1 · VOTARE',
  STAGE1_RESULTS: 'ETAPA 1 · REZULTATE',
  STAGE2_TRANSITION: 'FINALA MARE',
  STAGE2_WRITING: 'ETAPA 2 · SCRIERE',
  STAGE2_PREDICT: 'ZONA DE PARIURI',
  STAGE2_TWIST_REVEAL: 'SURPRIZĂ!',
  STAGE2_MATCHUP_INTRO: 'URMĂTORUL DUEL',
  STAGE2_MATCHUP_VOTE: 'VOTEAZĂ ACUM!',
  STAGE2_OVERTIME: 'PRELUNGIRI!!',
  STAGE2_MATCHUP_RESULT: 'CÂȘTIGĂTOR!',
  STAGE2_SCOREBOARD: 'CLASAMENT',
  END_GAME: 'CAMPION!',
};

function isRo() {
  return (state?.settings?.language || 'ro') === 'ro';
}

function trRound(name) {
  if (!isRo() || !name) return name || '';
  const map = {
    'ROUND OF 32': 'ȘAISPREZECIMI',
    'ROUND OF 16': 'OPTIMI',
    'QUARTERFINALS': 'SFERTURI',
    'SEMIFINALS': 'SEMIFINALE',
    'FINAL': 'FINALĂ',
  };
  return map[String(name).toUpperCase()] || name;
}

// Lightweight 10-12fps sprite cycling for Spinning Gold Coins, Warp Streaks & Lightning Arcs
let fxFrame = 0;
setInterval(() => {
  if (fxReadyCount < PRELOAD_FX.length) return;
  fxFrame++;
  const mood = tvFrame.dataset.mood;
  if (mood === 'battle' || mood === 'overtime') {
    warpLayer.src = `/assets/sprites/ui/warp_${fxFrame % 4}.webp`;
    seamSpark.src = `/assets/sprites/ui/spark_${fxFrame % 3}.webp`;
    seamBolt.src = `/assets/sprites/ui/bolt_${fxFrame % 4}.webp`;
  }
  const coins = document.querySelectorAll('.spin-coin:not(.hidden)');
  if (coins.length > 0) {
    const coinSrc = `/assets/sprites/ui/icon_${fxFrame % 14}.webp`;
    for (const c of coins) c.src = coinSrc;
  }
}, 90);

function triggerStarburst() {
  starburstFx.classList.remove('hidden');
  starburstFx.style.animation = 'none';
  void starburstFx.offsetWidth;
  starburstFx.style.animation = '';
  mixer.playSfx('sfx_starburst');
  setTimeout(() => starburstFx.classList.add('hidden'), 680);
}

async function unlockAudio() {
  const ok = await mixer.init();
  if (ok) {
    btnAudio.classList.remove('unlock-pulse');
    btnAudio.textContent = mixer.muted ? (isRo() ? 'FĂRĂ SUNET' : 'MUTED') : (isRo() ? 'SUNET ACTIV' : 'SOUND ON');
    btnAudio.classList.toggle('on', !mixer.muted);
    syncMusicForPhase(state?.phase);
  }
}

document.addEventListener('pointerdown', () => {
  if (!mixer.unlocked) unlockAudio();
}, { once: true });

btnAudio.addEventListener('click', async () => {
  if (!mixer.unlocked) await unlockAudio();
  else {
    mixer.setMuted(!mixer.muted);
    btnAudio.textContent = mixer.muted ? (isRo() ? 'FĂRĂ SUNET' : 'MUTED') : (isRo() ? 'SUNET ACTIV' : 'SOUND ON');
    btnAudio.classList.toggle('on', !mixer.muted);
  }
});

btnFs.addEventListener('click', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
});

let wasMutedBeforeTutorial = false;
function openTutorialOverlay() {
  if (!tutorialOverlay || !tutorialFrame) return;
  wasMutedBeforeTutorial = mixer.muted;
  if (mixer.unlocked && !mixer.muted) mixer.setMuted(true);
  tutorialFrame.src = '/tutorial/?embedded=1';
  tutorialOverlay.classList.remove('hidden');
  tutorialFrame.focus();
}
function closeTutorialOverlay() {
  if (!tutorialOverlay || tutorialOverlay.classList.contains('hidden')) return;
  tutorialOverlay.classList.add('hidden');
  tutorialFrame.src = 'about:blank';
  if (mixer.unlocked && !wasMutedBeforeTutorial) mixer.setMuted(false);
}
btnTutorial?.addEventListener('click', openTutorialOverlay);
btnCloseTutorial?.addEventListener('click', closeTutorialOverlay);
window.addEventListener('message', (ev) => {
  if (ev.origin === location.origin && ev.data?.type === 'CLOSE_TUTORIAL') {
    closeTutorialOverlay();
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && tutorialOverlay && !tutorialOverlay.classList.contains('hidden')) {
    closeTutorialOverlay();
    return;
  }
  if (tutorialOverlay && !tutorialOverlay.classList.contains('hidden')) return;
  if (e.key === 'm' || e.key === 'M') btnAudio.click();
  else if (e.key === 'f' || e.key === 'F') btnFs.click();
});

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getAvatarSrc({ id, avatarIndex, hasCustomAvatar, avatarVersion }, square = true) {
  if (hasCustomAvatar && id) {
    return { src: `/api/avatar/${encodeURIComponent(id)}?v=${avatarVersion || 1}`, isSelfie: true };
  }
  const idx = avatarIndex ?? 0;
  return {
    src: square ? `/assets/sprites/avatars/avatar_${idx}_sq.webp` : `/assets/sprites/avatars/avatar_${idx}.webp`,
    isSelfie: false,
  };
}

function applyHostingInfo(info) {
  if (!info) return;
  const joinUrl = info.joinUrl || '';
  if (joinUrl && joinUrl !== lastQrJoinUrl) {
    lastQrJoinUrl = joinUrl;
    document.getElementById('lobby-qr').src = `/api/qr.svg?t=${Date.now()}`;
  }
}

async function loadRoomInfo() {
  try {
    const res = await fetch('/api/info');
    const info = await res.json();
    applyHostingInfo(info);
    document.getElementById('lobby-lock-badge')?.classList.toggle('hidden', !info.lobbyLocked);
  } catch {}
}

const HYPE_META = {
  fire: {
    ro: 'HYPE', en: 'HYPE', color: '#FB7185',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c1 3 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-4 2-5 0 2 1.5 3 2.5 3C11.5 7.5 11 4.5 12 2z"/></svg>',
  },
  zap: {
    ro: 'BOOST', en: 'BOOST', color: '#38BDF8',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  },
  laugh: {
    ro: 'HAHA', en: 'HAHA', color: '#FCD34D',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>',
  },
  clap: {
    ro: 'BRAVO', en: 'BRAVO', color: '#34D399',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>',
  },
  wow: {
    ro: 'GENIAL', en: 'GENIUS', color: '#C084FC',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
  },
  boo: {
    ro: 'HUUU', en: 'NOPE', color: '#F43F5E',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3H10z"/><path d="M17 2h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3"/></svg>',
  },
};
let lastHypeSfxAt = 0;

function spawnHypeReaction(ev) {
  if (!hypeLayer || !ev) return;
  const meta = HYPE_META[ev.kind] || HYPE_META.fire;
  while (hypeLayer.children.length >= 18) {
    hypeLayer.firstElementChild?.remove();
  }
  const el = document.createElement('div');
  el.className = 'hype-float';
  const leftPct = 8 + Math.random() * 76;
  const drift1 = Math.round((Math.random() - 0.5) * 34);
  const drift2 = Math.round((Math.random() - 0.5) * 44);
  el.style.left = `${leftPct.toFixed(1)}%`;
  el.style.setProperty('--hc', meta.color);
  el.style.setProperty('--hx1', `${drift1}px`);
  el.style.setProperty('--hx2', `${drift2}px`);
  const label = isRo() ? meta.ro : meta.en;
  const who = ev.name ? `<span class="hype-who">${esc(ev.name)}</span>` : '';
  el.innerHTML = `${meta.svg}<span>${label}</span>${who}`;
  hypeLayer.appendChild(el);
  setTimeout(() => el.remove(), 1950);

  const now = Date.now();
  if (now - lastHypeSfxAt > 180) {
    lastHypeSfxAt = now;
    mixer.playSfx('sfx_ui_click');
  }
  const bx = (leftPct / 100) * (tvFrame.clientWidth || 1280);
  const by = (tvFrame.clientHeight || 720) - 56;
  triggerBurst(bx, by, [meta.color, '#FFFFFF']);
}

function connectWs() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}/ws`);
  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ t: 'SCREEN_HELLO', v: 1, d: {} }));
  });
  ws.addEventListener('message', (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    if (m.t === 'BIGSCREEN_STATE') {
      state = m.d;
      render();
    } else if (m.t === 'HOSTING_UPDATE') {
      applyHostingInfo(m.d);
    } else if (m.t === 'VOTE_LIVE_TICK' && state?.stage2?.currentMatchup) {
      state.stage2.currentMatchup.tally = m.d;
      updateContentionBar(m.d, true);
      if (state.phase === 'STAGE2_OVERTIME') {
        mixer.setOvertimeIntensity(Math.min(1, (m.d.totalVotes || 0) / 80));
      }
    } else if (m.t === 'HYPE_EVENT') {
      spawnHypeReaction(m.d);
    } else if (m.t === 'PAUSE_STATE' && state) {
      state.paused = m.d.paused;
      state.phaseEndsAt = m.d.phaseEndsAt;
      pauseVeil.classList.toggle('hidden', !state.paused);
    } else if (m.t === 'TIMER_SYNC' && state) {
      state.phaseEndsAt = m.d.phaseEndsAt;
      if (typeof m.d.lockIn === 'boolean' && state.stage2) {
        state.stage2.lockIn = m.d.lockIn;
      }
    }
  });
  ws.addEventListener('close', () => setTimeout(connectWs, 1000));
}

// Countdown clock with <= 5s urgency pulse + tick SFX
setInterval(() => {
  const elClock = document.getElementById('top-timer');
  const elLockIn = document.getElementById('m-lockin-pill');
  if (!state || !state.phaseEndsAt || state.phase === 'LOBBY' || state.phase === 'END_GAME' || state.paused) {
    elClock.classList.add('hidden');
    elClock.classList.remove('urgent');
    elLockIn?.classList.add('hidden');
    lastTickSecond = -1;
    return;
  }
  elClock.classList.remove('hidden');
  const sec = Math.max(0, Math.ceil((state.phaseEndsAt - Date.now()) / 1000));
  elClock.textContent = String(sec);
  if (elLockIn) {
    const showLock = state.phase === 'STAGE2_MATCHUP_VOTE' && state.stage2?.lockIn && sec > 0;
    elLockIn.classList.toggle('hidden', !showLock);
    if (showLock) {
      elLockIn.textContent = isRo() ? `TOȚI AU VOTAT · ${sec}s` : `LOCKING IN ${sec}s`;
    }
  }
  const urgent = sec > 0 && sec <= 5;
  elClock.classList.toggle('urgent', urgent);
  if (urgent && sec !== lastTickSecond) {
    lastTickSecond = sec;
    if (sec === 3) mixer.playSfx('sfx_countdown_321');
    else mixer.playSfx('sfx_timer_tick');
  } else if (sec === 0 && lastTickSecond !== 0) {
    lastTickSecond = 0;
    mixer.playSfx('sfx_timer_zero');
  }
}, 150);

function moodForPhase(ph) {
  if (!ph || ph === 'LOBBY') return 'lobby';
  if (ph.startsWith('STAGE1')) return 'stage1';
  if (ph === 'STAGE2_WRITING' || ph === 'STAGE2_TRANSITION') return 'writing';
  if (ph === 'STAGE2_PREDICT') return 'predict';
  if (ph === 'STAGE2_TWIST_REVEAL') return 'twist';
  if (ph === 'STAGE2_OVERTIME') return 'overtime';
  if (ph === 'STAGE2_MATCHUP_INTRO' || ph === 'STAGE2_MATCHUP_VOTE') return 'battle';
  if (ph === 'STAGE2_MATCHUP_RESULT' || ph === 'STAGE2_SCOREBOARD' || ph === 'END_GAME') return 'winner';
  return 'lobby';
}

function syncMusicForPhase(ph) {
  if (!mixer.unlocked || !ph) return;
  if (ph === 'LOBBY' || ph === 'STAGE1_INTRO') mixer.playMusic('music_lobby');
  else if (ph === 'STAGE1_WRITING' || ph === 'STAGE2_WRITING' || ph === 'STAGE2_PREDICT') mixer.playMusic('music_writing');
  else if (ph === 'STAGE1_VOTING' || ph === 'STAGE2_MATCHUP_INTRO' || ph === 'STAGE2_MATCHUP_VOTE') {
    const isFinal = state?.stage2?.currentMatchup?.isFinal;
    mixer.playMusic(isFinal ? 'music_final' : 'music_battle');
  } else if (ph === 'STAGE2_OVERTIME') {
    mixer.playMusic('music_overtime');
    mixer.startOvertimeCrowd();
    mixer.playSfx('sfx_overtime_slam');
    mixer.playSfx('host_overtime', 'vo');
  } else if (ph === 'STAGE2_SCOREBOARD' || ph === 'STAGE1_RESULTS') {
    mixer.playMusic('music_scoreboard');
  } else if (ph === 'END_GAME') {
    mixer.playMusic('music_credits');
  }
  if (ph !== 'STAGE2_OVERTIME') mixer.stopOvertimeCrowd();
}

function showView(id) {
  for (const el of document.querySelectorAll('.view')) {
    el.classList.toggle('hidden', el.id !== id);
  }
}

function updateContentionBar(tally, fromLiveTick = false) {
  if (!tally) return;
  const lp = Math.round((tally.leftPct ?? 0.5) * 100);
  const rp = 100 - lp;

  if (fromLiveTick && Math.abs(lp - lastLeftPct) >= 3) {
    mixer.playVoteShift();
  }
  lastLeftPct = lp;

  animatePctReadouts(lp);
  document.getElementById('bar-left').style.width = `${lp}%`;
  document.getElementById('bar-right').style.width = `${rp}%`;

  // Physically shove opposing beams across the arena (clamped 30%..70% so text & avatars stay crisp!)
  const beamLeft = document.getElementById('beam-left');
  const beamRight = document.getElementById('beam-right');
  const clampedL = Math.max(30, Math.min(70, lp));
  const clampedR = 100 - clampedL;
  beamLeft.style.flexBasis = `${clampedL}%`;
  beamRight.style.flexBasis = `${clampedR}%`;
  beamLeft.classList.toggle('compact', clampedL <= 36);
  beamRight.classList.toggle('compact', clampedR <= 36);

  // Competitive momentum states: leading side push + tight-duel VS tension
  const isTied = Math.abs(lp - 50) <= 5;
  beamLeft.classList.toggle('leading', lp > 55);
  beamRight.classList.toggle('leading', rp > 55);
  const vsEl = document.getElementById('m-vs-badge');
  if (vsEl) vsEl.classList.toggle('tension', isTied && (tally.totalVotes || 0) > 0);

  // Kinetic vote impact punch + Canvas2D collision sparks at the live seam
  const tvNow = tally.totalVotes || 0;
  if (fromLiveTick && tvNow > lastTotalVotes) {
    const accent = lp >= rp ? '#D93E9D' : '#38BDF8';
    triggerClash(clampedL / 100, accent);
    const punchEl = lp >= rp ? document.getElementById('m-votes-left') : document.getElementById('m-votes-right');
    for (const el of [punchEl, vsEl]) {
      if (!el) continue;
      el.classList.remove('vote-punch');
      void el.offsetWidth;
      el.classList.add('vote-punch');
    }
  }
  lastTotalVotes = tvNow;

  // Dynamic text scaling inside beams anchored away from the avatar
  const bias = (lp - 50) / 50; // -1..+1
  const cLeft = beamLeft.querySelector('.beam-content');
  const cRight = beamRight.querySelector('.beam-content');
  cLeft.style.transform = `scale(${(1 + bias * 0.06).toFixed(3)})`;
  cRight.style.transform = `scale(${(1 - bias * 0.06).toFixed(3)})`;

  const sL = document.getElementById('m-split-left');
  const sR = document.getElementById('m-split-right');
  const audLbl = document.getElementById('m-aud-label');
  const ro = isRo();
  if (tally.isOvertime) {
    sL.textContent = `${tally.leftPlayerVotes || 0} ${ro ? 'APĂSĂRI' : 'TAPS'}`;
    sR.textContent = `${tally.rightPlayerVotes || 0} ${ro ? 'APĂSĂRI' : 'TAPS'}`;
    audLbl.textContent = ro ? 'PRELUNGIRI LIVE!' : 'OVERTIME MASH LIVE!';
  } else if ((tally.leftAudienceVotes || 0) + (tally.rightAudienceVotes || 0) > 0) {
    const finTotL = tally.leftPlayerVotes || 0;
    const finTotR = tally.rightPlayerVotes || 0;
    const audTotL = tally.leftAudienceVotes || 0;
    const audTotR = tally.rightAudienceVotes || 0;
    sL.textContent = `${finTotL}F · ${audTotL}P`;
    sR.textContent = `${finTotR}F · ${audTotR}P`;
    audLbl.textContent = ro
      ? `PUBLIC VIP (${audTotL + audTotR}) · FINALIȘTI (${finTotL + finTotR})`
      : `AUDIENCE VIP (${audTotL + audTotR}) · FINALISTS (${finTotL + finTotR})`;
  } else {
    const lv = tally.leftPlayerVotes || 0;
    const rv = tally.rightPlayerVotes || 0;
    const tv = tally.totalVotes || 0;
    sL.textContent = `${lv} ${ro ? (lv === 1 ? 'VOT' : 'VOTURI') : (lv === 1 ? 'VOTE' : 'VOTES')}`;
    sR.textContent = `${rv} ${ro ? (rv === 1 ? 'VOT' : 'VOTURI') : (rv === 1 ? 'VOTE' : 'VOTES')}`;
    audLbl.textContent = `${tv} ${ro ? (tv === 1 ? 'VOT TOTAL' : 'VOTURI TOTALE') : (tv === 1 ? 'TOTAL VOTE' : 'TOTAL VOTES')}`;
  }

  // Whole battle rig tilts (±4.6°) + 4-tier tremor shake + lightning seam activation!
  const rig = document.getElementById('battle-rig');
  const margin = Math.abs(lp - rp);
  const tilt = ((rp - lp) / 100) * 4.6;
  rig.style.transform = `rotate(${tilt.toFixed(2)}deg)`;
  rig.classList.toggle('electric', Boolean(tally.isOvertime || margin >= 18));
  rig.classList.remove('shake-1', 'shake-2', 'shake-3', 'shake-4');
  if (tally.isOvertime) rig.classList.add('shake-4');
  else if (margin >= 55) rig.classList.add('shake-3');
  else if (margin >= 25) rig.classList.add('shake-2');
  else if (margin >= 6) rig.classList.add('shake-1');
}

function render() {
  if (!state) return;
  if (state.hosting) applyHostingInfo(state.hosting);
  document.getElementById('lobby-lock-badge')?.classList.toggle('hidden', !state.lobbyLocked);

  const labels = isRo() ? PHASE_LABELS_RO : PHASE_LABELS_EN;
  document.getElementById('top-room').textContent = state.roomCode;
  document.getElementById('lobby-code').textContent = state.roomCode;
  document.getElementById('top-phase').textContent = labels[state.phase] || state.phase.replace(/_/g, ' ');
  document.getElementById('top-players').textContent = `${state.playerCount} ${isRo() ? (state.playerCount === 1 ? 'JUCĂTOR' : 'JUCĂTORI') : (state.playerCount === 1 ? 'PLAYER' : 'PLAYERS')}`;
  pauseVeil.classList.toggle('hidden', !state.paused);
  const nextMood = moodForPhase(state.phase);
  tvFrame.dataset.mood = nextMood;
  setBackdropMood(nextMood);
  if (nextMood === 'overtime') setBackdropSpeed(2.8);
  else if (nextMood === 'battle') setBackdropSpeed(1.5);
  else setBackdropSpeed(1.0);
  scanlineFx.classList.toggle('hidden', state.phase !== 'STAGE2_TWIST_REVEAL');

  if (state.phase === 'LOBBY' && state.playerCount > lastPlayersCount) {
    mixer.playSfx('sfx_player_join');
    triggerBurst(920, 320, ['#00FAFF', '#FFEB00', '#DF4FA7']);
  }
  lastPlayersCount = state.playerCount;

  const sfxOnly = state.settings?.sfxOnly !== false;

  if (state.phase !== lastPhase) {
    const prevPhase = lastPhase;
    lastPhase = state.phase;
    lastTickSecond = -1;
    syncMusicForPhase(state.phase);

    if (prevPhase === 'STAGE2_PREDICT') mixer.playSfx('sfx_pred_off');
    if (state.phase === 'STAGE2_TRANSITION') triggerStarburst();
    if (state.phase === 'STAGE2_WRITING' && !sfxOnly) {
      const pAudio = state.stage2?.tree?.promptAudio?.prompt;
      if (pAudio) mixer.playUrl(pAudio, 'vo');
    }
    if (state.phase === 'STAGE2_PREDICT') {
      mixer.playSfx('sfx_pred_on');
      if (!sfxOnly) mixer.playSfx('host_pred_start', 'vo');
    }
    if (state.phase === 'STAGE2_TWIST_REVEAL') {
      mixer.playSfx('sfx_blind_wipe');
      if (!sfxOnly) {
        const tm = state.stage2?.tree?.twistMode;
        mixer.playSfx(tm === 'TRIPLE_BLIND' ? 'host_triple_blind' : 'host_blind', 'vo');
        const twistNum = (state.stage2?.tree?.activePrompt?.twistNumber || 1) - 1;
        const tAudio = state.stage2?.tree?.promptAudio?.twists?.[twistNum];
        if (tAudio) setTimeout(() => mixer.playUrl(tAudio, 'vo'), 1500);
      }
    }
    if (state.phase === 'STAGE2_MATCHUP_INTRO') mixer.playSfx('sfx_matchup_start');
    if (state.phase === 'STAGE2_MATCHUP_VOTE') mixer.playSfx('sfx_clash');
    if (state.phase === 'STAGE2_SCOREBOARD') {
      mixer.playSfx('sfx_scores_slam');
      mixer.playSfx('sfx_score_inc');
      if (!sfxOnly) mixer.playSfx('host_scoreboard', 'vo');
    }
    if (state.phase === 'STAGE2_MATCHUP_RESULT') {
      const lr = state.stage2?.lastResult;
      const fin = lr?.isBracketFinal;
      mixer.playSfx(fin ? 'sfx_win_final' : 'sfx_win_matchup');
      mixer.playSfx('sfx_coin');
      if (fin && lr?.predictionWinnersCount > 0) {
        setTimeout(() => mixer.playSfx('sfx_winning_bets'), 900);
      }
      if (!sfxOnly) mixer.playSfx(Math.random() < 0.5 ? 'host_winner' : 'host_winner_alt', 'vo');
      triggerBurst(lr?.winnerSide === 'left' ? 320 : 960, 360, ['#FFEB00', '#FFFFFF', '#DF4FA7']);
    }
    if (state.phase === 'END_GAME') {
      triggerStarburst();
      triggerBurst(640, 260, ['#FFEB00', '#00FAFF', '#DF4FA7', '#3CFFA0']);
    }
  }

  const ph = state.phase;

  if (ph === 'LOBBY') {
    showView('view-lobby');
    const ro = isRo();
    const scanEyebrow = document.querySelector('.qr-eyebrow');
    if (scanEyebrow) {
      const lbl = ro ? 'SCANEAZĂ ȘI JOACĂ' : 'SCAN TO PLAY';
      scanEyebrow.textContent = lbl;
      scanEyebrow.dataset.text = lbl;
    }
    const qrTip = document.querySelector('.qr-tip');
    if (qrTip) qrTip.textContent = ro ? 'Alege un robot sau fă-ți un selfie!' : 'Pick a bot or snap a selfie!';
    const rTitle = document.querySelector('.roster-title');
    if (rTitle) rTitle.textContent = ro ? 'JUCĂTORI ÎN ARENĂ' : 'CHALLENGERS IN ARENA';
    const emptySub = document.querySelector('.empty-sub');
    if (emptySub) emptySub.textContent = ro ? 'Scanează codul QR cu camera telefonului pentru a intra' : 'Point your phone camera at the QR code to join';
    document.getElementById('lobby-count').textContent = `${state.connectedCount ?? state.playerCount} / 150`;
    const roster = state.rosterPreview || [];
    document.getElementById('lobby-empty').classList.toggle('hidden', roster.length > 0);
    const rosterEl = document.getElementById('lobby-roster');
    rosterEl.classList.toggle('dense', roster.length > 36 && roster.length <= 72);
    rosterEl.classList.toggle('ultra-dense', roster.length > 72);
    rosterEl.innerHTML = roster
      .map((p) => {
        const av = getAvatarSrc(p, true);
        const off = p.connected === false;
        return `
          <div class="player-tile ${p.isVip ? 'vip' : ''} ${off ? 'is-offline' : ''}">
            <img class="${av.isSelfie ? 'is-selfie' : ''}" src="${av.src}" alt="" />
            <div class="pname">${esc(p.name)}${off ? ' · OFF' : ''}</div>
          </div>`;
      })
      .join('');
    return;
  }

  if (ph.startsWith('STAGE1')) {
    showView('view-stage1');
    const ro = isRo();
    const s1 = state.stage1 || {};
    const titleStr = ro
      ? `CALIFICĂRI REGIONALE · RUNDA ${s1.waveNumber || 1} (${s1.totalGroups || 0} GRUPE)`
      : `REGIONAL QUALIFIERS · WAVE ${s1.waveNumber || 1} (${s1.totalGroups || 0} PODS)`;
    const h1 = document.getElementById('s1-title');
    h1.textContent = titleStr;
    h1.dataset.text = titleStr;

    const grid = document.getElementById('s1-grid');
    const spot = document.getElementById('s1-spotlight');
    const progPill = document.getElementById('s1-progress-pill');

    if (ph === 'STAGE1_RESULTS' && s1.lastResult) {
      grid.classList.add('hidden');
      spot.classList.remove('hidden');
      const ro = isRo();
      progPill.textContent = `${s1.lastResult.survivorsCount} ${ro ? 'CALIFICAȚI' : 'ADVANCE'}`;
      document.getElementById('s1-sub').textContent = s1.lastResult.stage2Ready
        ? (ro ? `${s1.lastResult.survivorsCount} FINALIȘTI INTRĂ ÎN BRACKET-UL PRINCIPAL!` : `${s1.lastResult.survivorsCount} FINALISTS ADVANCING TO THE BIG-SCREEN MAIN BRACKET!`)
        : (ro ? `${s1.lastResult.survivorsCount} CALIFICAȚI MERG ÎN RUNDA URMĂTOARE!` : `${s1.lastResult.survivorsCount} SURVIVORS ADVANCE TO THE NEXT QUALIFIER WAVE!`);
      spot.innerHTML = (s1.lastResult.spotlight || [])
        .map((s) => {
          const av = getAvatarSrc(
            {
              id: s.authorId,
              avatarIndex: s.authorAvatarIndex,
              hasCustomAvatar: s.authorHasCustomAvatar,
              avatarVersion: s.authorAvatarVersion,
            },
            true
          );
          return `
            <div class="spot-card">
              <div class="spot-prompt">${esc(s.prompt)}</div>
              <div class="spot-win">“${esc(s.winningText)}”</div>
              ${s.hint ? `<div class="spot-hint"><strong>Răspuns clasic:</strong> ${esc(s.hint)}</div>` : ''}
              <div class="spot-foot">
                <img class="spot-av ${av.isSelfie ? 'is-selfie' : ''}" src="${av.src}" alt="" />
                <div class="spot-by">${esc(s.authorName)} · ${s.votes} VOTES</div>
                <img class="spot-coin spin-coin" src="/assets/sprites/ui/icon_0.webp" alt="" />
              </div>
            </div>`;
        })
        .join('');
    } else {
      spot.classList.add('hidden');
      grid.classList.remove('hidden');
      const groups = s1.groups || [];
      grid.classList.toggle('pods-dense', groups.length > 24);
      const totalMembers = groups.reduce((acc, g) => acc + g.memberCount, 0);
      const totalDone = groups.reduce(
        (acc, g) => acc + (ph === 'STAGE1_VOTING' ? Math.min(g.memberCount, g.voteCount) : g.submittedCount),
        0
      );
      const ro = isRo();
      progPill.textContent = ph === 'STAGE1_VOTING'
        ? `${totalDone} ${ro ? 'VOTURI' : 'VOTES IN'}`
        : `${totalDone} / ${totalMembers} ${ro ? 'RĂSPUNSURI' : 'ANSWERS'}`;
      document.getElementById('s1-sub').textContent =
        ph === 'STAGE1_VOTING'
          ? (ro ? 'VOTARE ÎNCRUCIȘATĂ LIVE · FIECARE GRUPĂ VOTEAZĂ ALTE RĂSPUNSURI' : 'CROSS-BRACKET VOTING LIVE · EVERY POD JUDGES ANOTHER POD')
          : (ro ? '2-6 JUCĂTORI PER GRUPĂ · SCRIE CEL MAI AMUZANT RĂSPUNS PE TELEFON' : '2-6 PLAYERS PER POD · WRITE YOUR FUNNIEST ANSWER ON YOUR PHONE');
      grid.innerHTML = groups
        .map((g) => {
          const count = ph === 'STAGE1_VOTING' ? g.voteCount : g.submittedCount;
          const pct = Math.min(100, Math.round((count / Math.max(1, g.memberCount)) * 100));
          const complete = pct >= 100;
          return `
            <div class="pod-card ${complete ? 'complete' : ''}">
              <div class="pod-top"><span>${esc(g.id)}</span><span>${ph === 'STAGE1_VOTING' ? `${g.voteCount} VOTES` : `${g.submittedCount}/${g.memberCount}`}</span></div>
              <div class="pod-prompt">${esc(g.prompt)}</div>
              <div class="pod-bar"><div class="pod-fill" style="width:${pct}%"></div></div>
            </div>`;
        })
        .join('');
    }
    return;
  }

  if (ph === 'STAGE2_TRANSITION') {
    showView('view-s2-intro');
    const ro = isRo();
    document.getElementById('s2-intro-count').textContent = state.activeCount;
    const hk = document.querySelector('.hero-kicker');
    if (hk) hk.textContent = ro ? 'ETAPA 2 · FINALA MARE' : 'STAGE 2 · MAIN STAGE BRACKET';
    const ht = document.querySelector('.hero-title');
    if (ht) ht.textContent = ro ? 'FINALIȘTI INTRĂ ÎN ARENĂ' : 'FINALISTS ENTER THE ARENA';
    const hs = document.getElementById('s2-intro-sub');
    if (hs) {
      const audCount = state.audienceCount || Math.max(0, (state.playerCount || 0) - (state.activeCount || 0));
      hs.textContent = ro
        ? `${audCount} jucători intră în Publicul VIP. Votul vostru decide duelurile și câștigați bani la Zona de Pariuri.`
        : 'Everyone else powers the Audience Section. Your votes sway every battle and you can win cash in the Prediction Zone.';
    }
    return;
  }

  if (ph === 'STAGE2_WRITING' || ph === 'STAGE2_PREDICT' || ph === 'STAGE2_TWIST_REVEAL') {
    showView('view-s2-bracket');
    const ro = isRo();
    const tree = state.stage2?.tree;
    const hype = state.stage2?.hype?.total || 0;
    const audCnt = state.audienceCount || 0;
    document.getElementById('b-round-badge').textContent = tree?.bracketName || 'BRACKET';
    const crowdPill = document.getElementById('b-crowd-pill');
    if (crowdPill) {
      const showCrowd = ph === 'STAGE2_WRITING' && (audCnt > 0 || hype > 0);
      crowdPill.classList.toggle('hidden', !showCrowd);
      if (showCrowd) {
        crowdPill.textContent = ro
          ? `${audCnt} PUBLIC VIP · ${hype} REACȚII`
          : `${audCnt} AUDIENCE VIP · ${hype} CHEERS`;
      }
    }
    document.getElementById('b-prompt').textContent =
      ph === 'STAGE2_TWIST_REVEAL' ? (ro ? 'OCHII PE ECRAN PENTRU SURPRIZĂ!' : 'EYES UP FOR THE TWIST!') : tree?.basePrompt || '';
    renderBracketTree(document.getElementById('b-tree-stage'), tree, { hideAnswers: ph === 'STAGE2_WRITING' });

    const ov = document.getElementById('b-overlay');
    ov.classList.toggle('pred-mode', ph === 'STAGE2_PREDICT');
    if (ph === 'STAGE2_TWIST_REVEAL') {
      const kicker = tree?.twistMode === 'TRIPLE_BLIND'
        ? (ro ? `SURPRIZĂ TRIPLĂ · TWIST #${tree?.activePrompt?.twistNumber || 1}` : `TRIPLE BLIND · TWIST #${tree?.activePrompt?.twistNumber || 1}`)
        : (ro ? 'SURPRIZĂ ÎN BRACKET!' : 'TIME FOR A BLIND BRACKET TWIST!');
      ov.classList.remove('hidden');
      ov.innerHTML = `
        <div class="twist-kicker title-3layer" data-text="${esc(kicker)}">${esc(kicker)}</div>
        <h1 class="twist-headline">${esc(tree?.activePrompt?.text)}</h1>
      `;
    } else if (ph === 'STAGE2_PREDICT') {
      const contenders = Object.values(tree?.entries || {}).filter((e) => e && e.text);
      const betCount = tree?.predictionCount || 0;
      const totalVoters = Math.max(1, state.connectedCount || state.playerCount || 1);
      const betPct = Math.min(100, Math.round((betCount / totalVoters) * 100));
      const dense = contenders.length > 8;
      ov.classList.remove('hidden');
      ov.innerHTML = `
        <div class="pred-shell">
          <div class="pred-top">
            <div class="pred-title-group">
              <div class="pred-title">${ro ? 'ZONA DE PARIURI' : 'PREDICTION ZONE'}</div>
              <div class="pred-sub">${ro ? 'Alege pe telefon răspunsul care crezi că va câștiga tot bracket-ul' : 'Pick on your phone which answer will win the entire bracket'}</div>
            </div>
            <div class="pred-stats">
              <span class="pred-bonus">+$1000 BONUS</span>
              <span class="pred-counter">${betCount} / ${totalVoters} ${ro ? 'PARIURI' : 'BETS'}</span>
            </div>
          </div>
          <div class="pred-prog-well"><div class="pred-prog-fill" style="width:${betPct}%"></div></div>
          <div class="pred-board ${dense ? 'dense' : ''}">
            ${contenders
              .map(
                (c, i) => `
              <div class="pred-ticket" style="animation-delay:${Math.min(i * 40, 320)}ms">
                <span class="pred-seed">#${String(i + 1).padStart(2, '0')}</span>
                <span class="pred-ans">${esc(c.text)}</span>
              </div>`
              )
              .join('')}
          </div>
        </div>
      `;
    } else {
      ov.classList.add('hidden');
    }
    return;
  }

  if (
    ph === 'STAGE2_MATCHUP_INTRO' ||
    ph === 'STAGE2_MATCHUP_VOTE' ||
    ph === 'STAGE2_OVERTIME' ||
    ph === 'STAGE2_MATCHUP_RESULT'
  ) {
    showView('view-matchup');
    const s2 = state.stage2 || {};
    const m = s2.currentMatchup;
    const tree = s2.tree;
    if (!m) return;

    document.getElementById('m-round-tag').textContent = `${tree?.bracketName || 'BRACKET'} · ${trRound(m.roundName)}`;
    document.getElementById('m-prompt-text').textContent = tree?.activePrompt?.text || tree?.basePrompt || '';

    const showResult = ph === 'STAGE2_MATCHUP_RESULT' && s2.lastResult;
    const hintPill = document.getElementById('m-hint-pill');
    if (hintPill) {
      if (showResult && tree?.hint) {
        hintPill.innerHTML = `<strong>RĂSPUNS CLASIC:</strong> ${esc(tree.hint)}`;
        hintPill.classList.remove('hidden');
      } else {
        hintPill.classList.add('hidden');
      }
    }

    const avL = getAvatarSrc({ id: m.left?.authorId, avatarIndex: m.left?.avatarIndex ?? 0, hasCustomAvatar: m.left?.hasCustomAvatar, avatarVersion: m.left?.avatarVersion }, true);
    const avR = getAvatarSrc({ id: m.right?.authorId, avatarIndex: m.right?.avatarIndex ?? 1, hasCustomAvatar: m.right?.hasCustomAvatar, avatarVersion: m.right?.avatarVersion }, true);
    const elAvL = document.getElementById('m-av-left');
    const elAvR = document.getElementById('m-av-right');
    elAvL.src = avL.src;
    elAvL.classList.toggle('is-selfie', avL.isSelfie);
    elAvR.src = avR.src;
    elAvR.classList.toggle('is-selfie', avR.isSelfie);

    document.getElementById('m-txt-left').textContent = m.left?.text || '';
    document.getElementById('m-txt-right').textContent = m.right?.text || '';

    const bLeft = document.getElementById('beam-left');
    const bRight = document.getElementById('beam-right');
    if (m.id !== lastMatchupId) {
      lastMatchupId = m.id;
      lastLeftPct = 50;
      bLeft.classList.remove('slam-left');
      bRight.classList.remove('slam-right');
      void bLeft.offsetWidth;
      bLeft.classList.add('slam-left');
      bRight.classList.add('slam-right');
    }

    const elAuthL = document.getElementById('m-author-left');
    const elAuthR = document.getElementById('m-author-right');
    elAuthL.textContent = showResult ? (m.left?.authorName || '') : '';
    elAuthR.textContent = showResult ? (m.right?.authorName || '') : '';
    elAuthL.classList.toggle('visible', Boolean(showResult));
    elAuthR.classList.toggle('visible', Boolean(showResult));

    bLeft.classList.toggle('winner', Boolean(showResult && s2.lastResult.winnerSide === 'left'));
    bRight.classList.toggle('winner', Boolean(showResult && s2.lastResult.winnerSide === 'right'));
    bLeft.classList.toggle('loser', Boolean(showResult && s2.lastResult.winnerSide === 'right'));
    bRight.classList.toggle('loser', Boolean(showResult && s2.lastResult.winnerSide === 'left'));

    updateContentionBar(m.tally || { leftPct: 0.5, rightPct: 0.5, isOvertime: ph === 'STAGE2_OVERTIME' }, false);

    const vsBadge = document.getElementById('m-vs-badge');
    if (vsBadge) {
      vsBadge.classList.toggle('live', ph === 'STAGE2_MATCHUP_VOTE');
      vsBadge.classList.toggle('overtime', ph === 'STAGE2_OVERTIME');
    }

    const banner = document.getElementById('m-banner');
    const bannerText = document.getElementById('m-banner-text');
    const bannerEyebrow = document.getElementById('m-banner-eyebrow');
    const bannerTags = document.getElementById('m-banner-tags');
    const bannerPayout = document.getElementById('m-banner-payout');
    const bannerAv = document.getElementById('m-banner-av');
    const bannerCoin = document.getElementById('m-banner-coin');
    const winBolt = document.getElementById('m-win-bolt');
    if (ph === 'STAGE2_OVERTIME') {
      banner.classList.remove('hidden');
      banner.classList.add('is-overtime');
      bannerCoin.classList.add('hidden');
      bannerAv?.classList.add('hidden');
      bannerPayout?.classList.add('hidden');
      winBolt.classList.add('hidden');
      if (bannerEyebrow) bannerEyebrow.textContent = isRo() ? 'EGALITATE · PRELUNGIRI' : 'TIEBREAKER · OVERTIME';
      bannerText.textContent = isRo() ? 'APASĂ RAPID PE TELEFON!' : 'TAP FAST ON YOUR PHONE!';
      if (bannerTags) bannerTags.innerHTML = '';
    } else if (showResult) {
      const ro = isRo();
      const lr = s2.lastResult;
      const winSide = lr.winnerSide === 'left' ? m.left : m.right;
      const winAv = getAvatarSrc({
        id: winSide?.authorId,
        avatarIndex: winSide?.avatarIndex ?? 0,
        hasCustomAvatar: winSide?.hasCustomAvatar,
        avatarVersion: winSide?.avatarVersion,
      }, true);
      banner.classList.remove('hidden', 'is-overtime');
      bannerCoin.classList.add('hidden');
      winBolt.classList.add('hidden');
      if (bannerAv) {
        bannerAv.src = winAv.src;
        bannerAv.classList.toggle('is-selfie', winAv.isSelfie);
        bannerAv.classList.remove('hidden');
      }
      if (bannerEyebrow) {
        bannerEyebrow.textContent = lr.isBracketFinal
          ? (ro ? 'CAMPIONUL BRACKET-ULUI' : 'BRACKET CHAMPION')
          : (ro ? 'CÂȘTIGĂTORUL DUELULUI' : 'MATCHUP WINNER');
      }
      bannerText.textContent = lr.winnerName || 'PLAYER';
      if (bannerPayout) {
        bannerPayout.textContent = `+$${lr.pointsEarned || 0}`;
        bannerPayout.classList.remove('hidden');
      }
      const tags = [];
      if (lr.crowdSwing) tags.push(ro ? 'VALUL PUBLICULUI' : 'CROWD SWING');
      if (lr.underdog) tags.push(ro ? 'SURPRIZĂ!' : 'UPSET!');
      if (lr.unanimous) tags.push(ro ? 'UNANIM!' : 'UNANIMOUS!');
      if (lr.isBracketFinal && lr.predictionWinnersCount > 0) {
        tags.push(`${lr.predictionWinnersCount} ${ro ? 'PARIURI PLĂTITE' : 'BETS PAID'}`);
      }
      if (bannerTags) {
        bannerTags.innerHTML = tags.map((t) => `<span class="m-banner-tag">${esc(t)}</span>`).join('');
      }
    } else {
      banner.classList.add('hidden');
      banner.classList.remove('is-overtime');
      winBolt.classList.add('hidden');
    }
    return;
  }

  if (ph === 'STAGE2_SCOREBOARD') {
    showView('view-scoreboard');
    const sbTitle = document.querySelector('#view-scoreboard .sb-title');
    if (sbTitle) sbTitle.textContent = isRo() ? 'CLASAMENT' : 'SCORES';
    const rows = (state.leaderboard || []).slice(0, 8);
    document.getElementById('sb-rows').innerHTML = rows
      .map((p) => {
        const av = getAvatarSrc(p, true);
        return `
          <div class="sb-row ${p.rank === 1 ? 'top1' : ''}">
            <div class="sb-left">
              <strong style="color:#FFEB00;min-width:38px">#${p.rank}</strong>
              <img class="sb-av ${av.isSelfie ? 'is-selfie' : ''}" src="${av.src}" alt="" />
              <span>${esc(p.name)}</span>
              <span class="sb-role">${p.role}</span>
            </div>
            <span class="sb-score">$${p.score}</span>
          </div>`;
      })
      .join('');
    return;
  }

  if (ph === 'END_GAME') {
    showView('view-endgame');
    const winBox = document.getElementById('end-win-answer-box');
    if (state.endStats?.championAnswer) {
      winBox.classList.remove('hidden');
      document.getElementById('end-win-prompt').textContent = state.endStats.championPrompt
        ? `WINNING ANSWER · ${state.endStats.championPrompt.toUpperCase()}`
        : 'CHAMPIONSHIP WINNING ANSWER';
      document.getElementById('end-win-text').textContent = `“${state.endStats.championAnswer}”`;
    } else {
      winBox.classList.add('hidden');
    }

    const podium = state.endStats?.podium || (state.leaderboard || []).slice(0, 3);
    const ordered = podium.length === 3 ? [podium[1], podium[0], podium[2]] : podium;
    const ranks = podium.length === 3 ? [2, 1, 3] : ordered.map((_, i) => i + 1);
    document.getElementById('end-podium').innerHTML = ordered
      .filter(Boolean)
      .map((p, idx) => {
        const av = getAvatarSrc(p, false);
        return `
          <div class="pod-col ${ranks[idx] === 1 ? 'p1' : ''}">
            <div class="pod-rank">${ranks[idx] === 1 ? 'CHAMPION #1' : `#${ranks[idx]}`}</div>
            <img class="${av.isSelfie ? 'is-selfie' : ''}" src="${av.src}" alt="" />
            <div class="pod-name">${esc(p.name)}</div>
            <div class="pod-pts">$${p.score}</div>
          </div>`;
      })
      .join('');
  }
}

loadRoomInfo();
connectWs();
