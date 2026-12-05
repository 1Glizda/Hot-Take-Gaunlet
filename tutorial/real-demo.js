/**
 * Shows the real game pages inside the tutorial: /screen?demo on the big screen and /play?demo on the phone.
 * Both pages take recorded server messages (demo-states.json) via postMessage, so they render with the
 * game's own code and look exactly like a live game. One iframe pair is reused and laid over the active
 * slide's slots ([data-real="screen"|"phone"]), because moving an iframe in the DOM reloads it.
 */
import { sfx, tapSfx, impact } from './fx.js';

const SELFIE = '/assets/sprites/avatars/demo-selfie.jpg';
const SCREEN_W = 1600, SCREEN_H = 900;
const PHONE_W = 390, PHONE_H = 844, STATUS_H = 47; // iPhone 14 points; the page starts under the status bar

const dataP = fetch('/tutorial/demo-states.json').then((r) => r.json());

// iOS Camera glyphs, drawn like SF Symbols (stroke icons on black)
const svg = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
const ICON = {
  flash: svg('<circle cx="12" cy="12" r="10"/><path d="M13 5.5 8.5 13H12l-1 5.5 4.5-7.5H12z" fill="currentColor" stroke="none"/>'),
  chev: svg('<path d="m7 14 5-5 5 5"/>', 'stroke-width="2"'),
  live: svg('<circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="5.8"/><circle cx="12" cy="12" r="9.6" stroke-dasharray="1.2 2.1"/>'),
  expand: svg('<path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/>', 'stroke-width="1.8"'),
  flip: svg('<path d="M5 9a7.5 7.5 0 0 1 13.4-2.6M19 15a7.5 7.5 0 0 1-13.4 2.6"/><path d="M18.6 3v3.6H15M5.4 21v-3.6H9"/>', 'stroke-width="1.8"'),
};

function frame(cls, src, w, h) {
  const wrap = document.createElement('div');
  wrap.className = `real-frame ${cls}`;
  wrap.innerHTML = `<iframe src="${src}" width="${w}" height="${h}" tabindex="-1" aria-hidden="true" scrolling="no"></iframe>`;
  document.body.appendChild(wrap);
  const iframe = wrap.querySelector('iframe');
  const ready = new Promise((res) => iframe.addEventListener('load', () => { prepFrame(iframe); res(); }, { once: true }));
  return { wrap, iframe, ready, w, h };
}

const screen = frame('real-screen', '/screen?demo=1', SCREEN_W, SCREEN_H);
const phone = frame('real-phone', '/play?demo=1', PHONE_W, PHONE_H - STATUS_H);
phone.wrap.insertAdjacentHTML('afterbegin', `
  <div class="ios-status"><span class="ios-time">9:41</span><span class="ios-island"></span><span class="ios-icons"><svg class="sig" viewBox="0 0 18 12"><rect x="0" y="7.5" width="3.2" height="4.5" rx="1"/><rect x="4.9" y="5.2" width="3.2" height="6.8" rx="1"/><rect x="9.8" y="2.8" width="3.2" height="9.2" rx="1"/><rect x="14.7" y="0" width="3.2" height="12" rx="1"/></svg><svg class="wifi" viewBox="0 0 16 12"><path d="M8 11.6 5.5 9.1a3.5 3.5 0 0 1 5 0z"/><path d="M3.4 7a6.5 6.5 0 0 1 9.2 0l-1.5 1.5a4.4 4.4 0 0 0-6.2 0z"/><path d="M1.1 4.7a9.7 9.7 0 0 1 13.8 0l-1.5 1.5a7.6 7.6 0 0 0-10.8 0z"/></svg><svg class="bat" viewBox="0 0 27 13"><rect x="0.6" y="0.6" width="23" height="11.8" rx="3.6" fill="none" stroke="currentColor" stroke-opacity="0.4" stroke-width="1.1"/><rect x="2.3" y="2.3" width="19.6" height="8.4" rx="2"/><path d="M25 4.3v4.4a2.3 2.3 0 0 0 0-4.4z" fill-opacity="0.4"/></svg></span></div>`);
phone.wrap.insertAdjacentHTML('beforeend', `
  <div class="ios-cam">
    <div class="ic-top">
      <span class="ic-btn">${ICON.flash}</span><span class="ic-btn ic-chev">${ICON.chev}</span><span class="ic-btn">${ICON.live}</span>
    </div>
    <div class="ic-finder"><img src="${SELFIE}" alt="" /><div class="ic-face"></div><div class="ic-zoom">${ICON.expand}</div></div>
    <div class="ic-modes"><span class="l">SLO-MO&ensp;CINEMATIC&ensp;VIDEO</span><span class="on">PHOTO</span><span class="r">PORTRAIT&ensp;PANO&ensp;SPATIAL</span></div>
    <div class="ic-bar"><div class="ic-thumb"><img src="${SELFIE}" alt="" /></div><div class="ic-shutter"></div><div class="ic-flip">${ICON.flip}</div></div>
    <div class="ic-blink"></div>
  </div>
  <div class="tap-layer"></div>`);
const cam = phone.wrap.querySelector('.ios-cam');

// Presentation tweaks inside the real pages: no clicks, no host-only buttons, selfies point at the demo photo
function prepFrame(iframe) {
  const doc = iframe.contentDocument;
  const st = doc.createElement('style');
  st.textContent = `
    html, body { pointer-events: none !important; overflow: hidden !important; }
    #btn-audio, #btn-fs, #btn-tutorial { visibility: hidden !important; }
    .tut-hl { outline: 4px solid #FCD34D !important; outline-offset: 4px; animation: tutHl 0.9s ease-in-out infinite alternate !important; }
    @keyframes tutHl { from { outline-color: rgba(252,211,77,0.35); } to { outline-color: #FCD34D; } }`;
  doc.head.appendChild(st);
  const fix = () => doc.querySelectorAll('img[src*="/api/avatar/"]').forEach((img) => { img.src = SELFIE; });
  new MutationObserver(fix).observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
}

// Recorded states carry old deadlines: give each one a fresh countdown so timers tick like in a game
function fresh(d, secs = 40) {
  const c = structuredClone(d);
  if (c.phaseEndsAt) c.phaseEndsAt = Date.now() + secs * 1000;
  return c;
}
async function post(target, t, d) {
  await target.ready;
  target.iframe.contentWindow.postMessage({ t, d }, location.origin);
}
const sendScreen = async (key, mod) => { const D = await dataP; let d = fresh(D.screen[key]); if (mod) d = mod(d); post(screen, 'BIGSCREEN_STATE', d); };
const sendPhone = async (key, mod) => { const D = await dataP; let d = fresh(D.phone[key]); if (mod) d = mod(d); post(phone, 'PLAYER_STATE', d); };
const resetPhone = () => post(phone, 'ERROR', { code: 'KICKED', message: '' }); // play.js: back to the join form

const $in = (target, sel) => target.iframe.contentDocument?.querySelector(sel);

// Finger tap on a real element of the phone page
function tap(sel) {
  const el = $in(phone, sel);
  if (!el) return;
  const r = el.getBoundingClientRect();
  const k = phone.scale || 1;
  const dot = document.createElement('div');
  dot.className = 'tap-dot';
  dot.style.left = `${(r.left + r.width / 2) * k}px`;
  dot.style.top = `${(r.top + r.height / 2) * k + STATUS_H * k}px`;
  phone.wrap.querySelector('.tap-layer').appendChild(dot);
  setTimeout(() => dot.remove(), 700);
  tapSfx();
  el.animate([{ transform: 'scale(1)' }, { transform: 'scale(0.95)' }, { transform: 'scale(1)' }], { duration: 220 });
}
function typeInto(sel, text, later) {
  const el = $in(phone, sel);
  if (!el) return;
  el.value = '';
  el.focus?.();
  [...text].forEach((ch, i) => later(i * 65, () => { el.value += ch; el.dispatchEvent(new Event('input', { bubbles: true })); }));
}
function highlight(target, sel) {
  target.iframe.contentDocument?.querySelectorAll('.tut-hl').forEach((e) => e.classList.remove('tut-hl'));
  if (sel) $in(target, sel)?.classList.add('tut-hl');
}
// Live vote ticks: glide from 50/50 to the recorded final tally, so the bar moves like a real vote
async function ticks(key, ms, later) {
  const list = (await dataP).ticks[key];
  const end = list[list.length - 1];
  const n = 10;
  for (let i = 1; i <= n; i++) {
    const k = i / n;
    const lp = 0.5 + (end.leftPct - 0.5) * k;
    const tk = {
      ...end,
      leftPct: lp,
      rightPct: 1 - lp,
      leftPlayerVotes: Math.round(end.leftPlayerVotes * k),
      rightPlayerVotes: Math.round(end.rightPlayerVotes * k),
      totalVotes: Math.round(end.totalVotes * k),
      tied: i < n ? false : end.tied,
    };
    later((i / n) * ms, () => post(screen, 'VOTE_LIVE_TICK', tk));
  }
}

// Variants of the lobby: ALEX with a given avatar
const alexAs = (avatarIndex, selfie) => (d) => {
  d.rosterPreview = d.rosterPreview.map((p) => (p.name === 'ALEX' ? { ...p, avatarIndex, hasCustomAvatar: selfie } : p));
  return d;
};

/** Per-slide scripts: [ms, fn(ctx)] where ctx = { later, step(n) } */
const SCRIPTS = {
  INTRARE: [
    [0, (c) => { resetPhone(); sendScreen('lobbyNoAlex'); c.step(1); }],
    [500, () => highlight(screen, '.qr-card')],
    [1700, (c) => { c.step(2); highlight(screen, '.qr-code-box'); typeInto('#inp-room', 'DEMO', c.later); }],
    [3000, (c) => { c.step(3); highlight(screen); typeInto('#inp-name', 'ALEX', c.later); }],
    [4400, (c) => { c.step(4); tap('#join-form .btn'); }],
    [4800, () => { sendPhone('lobbyJoined'); sendScreen('lobby', alexAs(0, false)); sfx('sfx_player_join'); }],
    [5400, () => highlight(screen, '.player-tile.vip')],
  ],
  AVATAR: [
    [0, (c) => { sendPhone('lobbyJoined'); sendScreen('lobby', alexAs(0, false)); c.step(1); }],
    [900, () => tap('#btn-next-av')],
    [1100, () => sendPhone('lobbyJoined', (d) => { d.player.avatarIndex = 1; return d; })],
    [1500, () => tap('#btn-next-av')],
    [1700, () => sendPhone('lobbyJoined', (d) => { d.player.avatarIndex = 2; return d; })],
    [2100, () => tap('#btn-next-av')],
    [2300, () => { sendPhone('lobbyRobot'); sendScreen('lobby', alexAs(3, false)); highlight(screen, '.player-tile.vip'); }],
    [3300, (c) => { c.step(2); tap('#btn-selfie'); }],
    [3700, () => { cam.classList.remove('shot'); cam.classList.add('on'); }],
    [4900, (c) => { c.step(3); cam.querySelector('.ic-shutter').animate([{ transform: 'scale(1)' }, { transform: 'scale(0.86)' }, { transform: 'scale(1)' }], { duration: 200 }); }],
    [5050, () => { cam.classList.add('shot'); tapSfx(); }],
    [6000, (c) => { cam.classList.remove('on', 'shot'); sendPhone('lobbySelfie'); sendScreen('lobby'); c.step(4); sfx('sfx_player_join'); }],
    [6400, () => highlight(screen, '.player-tile.vip')],
  ],
  START: [
    [0, (c) => { sendPhone('lobbySelfie'); sendScreen('lobby'); highlight(screen); c.step(1); }],
    [1600, (c) => { c.step(2); highlight(phone, '#btn-vip-start'); }],
    [2600, () => { highlight(phone); tap('#btn-vip-start'); }],
    [3000, (c) => { sendScreen('transition'); sendPhone('transition'); c.step(3); sfx('sfx_countdown_321'); impact(); }],
  ],
  SCRIERE: [
    [0, (c) => { sendScreen('writing'); sendPhone('writing'); c.step(1); }],
    [1700, (c) => { c.step(2); tap('#btn-hint-toggle'); }],
    [2000, () => sendPhone('writingHint')],
    [3000, (c) => { c.step(3); typeInto('#s2-ans', 'Bateria la 1%', c.later); }],
    [4400, (c) => { c.step(4); tap('#s2-write-form button[type="submit"], #s2-write-form .btn'); }],
    [4700, () => { sendPhone('writingDone'); sendScreen('writingDone'); sfx('sfx_score_inc'); }],
  ],
  PARIURI: [
    [0, (c) => { sendScreen('predict'); sendPhone('predict'); c.step(1); }],
    [1800, (c) => { c.step(2); tap('.pred-card .choice-btn'); }],
    [2100, () => { sendPhone('predictPicked'); sfx('sfx_coin'); }],
    [3000, (c) => c.step(3)],
  ],
  VOT: [
    [0, (c) => { sendScreen('duelIntro'); sendPhone('duelIntro'); c.step(1); sfx('sfx_clash'); impact(); }],
    [1800, (c) => { sendScreen('duelVote'); sendPhone('duelVote'); c.step(2); }],
    [3000, () => tap('#btn-vote-left')],
    [3200, (c) => { sendPhone('duelVoted'); c.step(3); ticks('duel', 3200, c.later); }],
    [6800, (c) => { sendScreen('duelResult'); sendPhone('duelResult'); c.step(4); sfx('sfx_win_matchup'); impact(); }],
  ],
  EGALITATE: [
    [0, (c) => { sendScreen('ot'); sendPhone('ot'); c.step(1); sfx('sfx_overtime_slam'); impact(); }],
    [1400, (c) => {
      c.step(2);
      for (let i = 0; i < 18; i++) c.later(i * 190, () => tap('#btn-vote-left'));
      ticks('ot', 3600, c.later);
    }],
    [5400, (c) => { if (c.has('screen', 'otResult')) sendScreen('otResult'); c.step(3); sfx('sfx_win_matchup'); impact(); }],
  ],
  SURPRIZĂ: [
    [0, (c) => { sendScreen('writing2'); sendPhone('writing2'); c.step(1); }],
    [2200, (c) => { sendScreen('twist'); sendPhone('twist'); c.step(2); sfx('sfx_starburst'); impact(); }],
    [4200, (c) => c.step(3)],
  ],
  GRUPE: [
    [0, (c) => { sendScreen('s1Intro'); sendPhone('s1Intro'); c.step(1); }],
    [1900, (c) => { sendScreen('s1Writing'); sendPhone('s1Writing'); c.step(2); }],
    [3700, (c) => { sendScreen('s1Voting'); sendPhone('s1Voting'); c.step(3); }],
    [4700, () => tap('.choice-btn')],
    [4900, () => sendPhone('s1Voted')],
    [6200, (c) => { sendScreen('s1Results'); sendPhone('s1Results'); c.step(4); sfx('sfx_scores_slam'); impact(); }],
  ],
};

// Lay the iframes over the active slide's slots, scaled to fit
function place(target, slot, w, h, top = 0) {
  if (!slot) { target.wrap.classList.remove('on'); return; }
  const r = slot.getBoundingClientRect();
  const k = r.width / w;
  target.scale = k;
  Object.assign(target.wrap.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  target.iframe.style.transform = `translateY(${top * k}px) scale(${k})`;
  target.wrap.classList.add('on');
}
let activeSec = null;
function layout() {
  place(screen, activeSec?.querySelector('[data-real="screen"]'), SCREEN_W, SCREEN_H);
  place(phone, activeSec?.querySelector('[data-real="phone"]'), PHONE_W, PHONE_H, STATUS_H);
  phone.wrap.style.setProperty('--k', phone.scale || 1);
}
window.addEventListener('resize', layout);

/** Called by the slide engine; returns the script length in ms (0 if the slide has no real frames). */
export function runReal(sec, later) {
  activeSec = sec;
  screen.wrap.classList.remove('on');
  phone.wrap.classList.remove('on');
  cam.classList.remove('on', 'shot');
  highlight(screen);
  const script = SCRIPTS[sec.dataset.script];
  if (!script) return 0;
  // wait for the slide's entrance animation to settle before measuring the slots
  later(560, layout);
  const ctx = {
    later,
    step: (n) => {
      sfx('sfx_player_join');
      sec.querySelectorAll('.callouts li').forEach((li, i) => {
        li.classList.toggle('on', i === n - 1);
        li.classList.toggle('done', i < n - 1);
      });
    },
    has: () => true,
  };
  sec.querySelectorAll('.callouts li').forEach((li) => li.classList.remove('on', 'done'));
  script.forEach(([ms, fn]) => later(ms + 600, () => fn(ctx)));
  return script[script.length - 1][0] + 600;
}
