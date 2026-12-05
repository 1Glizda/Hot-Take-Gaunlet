/**
 * Tutorial controller: slide engine with auto-advance, keyboard navigation and touch swipe.
 */

import { runReal } from './real-demo.js';
import { sfx, tapSfx, unlockSound, toggleSound, wipe } from './fx.js';

const slides = Array.from(document.querySelectorAll('.slide'));
const elReadout = document.getElementById('chapter-readout');
const elDots = document.getElementById('dots');
const elProgFill = document.getElementById('prog-fill');
const btnPrev = document.getElementById('btn-prev');
const btnNext = document.getElementById('btn-next');
const btnPlay = document.getElementById('btn-play');
const btnReplay = document.getElementById('btn-replay');
const btnMode = document.getElementById('btn-mode');
const presenterBar = document.getElementById('presenter-bar');

const BEAT_MS = 6500; // slides without data-steps
const HOLD_MS = 2600; // pause after a slide's last step before auto-advancing
let beatMs = BEAT_MS;
let idx = 0;
let paused = true; // PLAY/PAUSE freezes the beat clock; nothing plays until a start-menu choice
let manual = false; // MANUAL: hold on each slide until NEXT
let elapsed = 0;
let lastTs = performance.now();

// Build chapter indicator dots
slides.forEach((s, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'beat-dot';
  b.setAttribute('aria-label', `Pasul ${i + 1}: ${s.dataset.title || ''}`);
  b.addEventListener('click', () => goTo(i));
  elDots.appendChild(b);
});

const dotBtns = Array.from(elDots.querySelectorAll('.beat-dot'));

const startOverlay = document.getElementById('start-overlay');
function startRun(asManual) {
  manual = asManual;
  paused = false;
  goTo(0);
}
document.getElementById('btn-start-auto').addEventListener('click', () => startRun(false));
document.getElementById('btn-start-manual').addEventListener('click', () => startRun(true));

// The game's own cue for each kind of slide, played as it comes in
const SLIDE_SFX = { intro: 'sfx_starburst', chapter: 'sfx_matchup_start', beat: 'sfx_blind_wipe', final: 'sfx_win_final' };
let shown = false;

function goTo(nextIdx) {
  unlockSound(); // every caller is a click, key or swipe, except auto-advance, which runs after one
  if (!startOverlay.hidden) {
    startOverlay.hidden = true;
    paused = false;
  }
  idx = (nextIdx + slides.length) % slides.length;
  elapsed = 0;
  if (shown) wipe(showSlide);
  else showSlide();
  shown = true;
}

function showSlide() {
  const sec = slides[idx];
  const kind = Object.keys(SLIDE_SFX).find((k) => sec.classList.contains(k));
  if (kind) sfx(SLIDE_SFX[kind]);
  slides.forEach((s, i) => s.classList.toggle('active', i === idx));
  dotBtns.forEach((d, i) => {
    d.classList.toggle('active', i === idx);
    d.classList.toggle('done', i < idx);
  });
  updateBar();
  elProgFill.style.width = '0%';
  playSlide(slides[idx]);
}

function updateBar() {
  const num = String(idx + 1).padStart(2, '0');
  const tot = String(slides.length).padStart(2, '0');
  elReadout.textContent = `${num} / ${tot} · ${slides[idx].dataset.title || ''}${manual ? ' (MANUAL)' : ''}`;
  btnPlay.textContent = paused ? 'PLAY' : 'PAUSE';
  btnMode.textContent = manual ? 'MANUAL' : 'AUTO';
  btnMode.classList.toggle('manual', manual);
}

function togglePlay() {
  if (!startOverlay.hidden) return startRun(false);
  paused = !paused;
  updateBar();
}

function toggleFullscreen() {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
}

btnPrev.addEventListener('click', () => goTo(idx - 1));
btnNext.addEventListener('click', () => goTo(idx + 1));
btnPlay.addEventListener('click', togglePlay);
btnReplay.addEventListener('click', () => goTo(idx));
btnMode.addEventListener('click', () => {
  manual = !manual;
  updateBar();
});
document.getElementById('btn-hide').addEventListener('click', () => presenterBar.classList.toggle('hidden-hud'));
document.getElementById('btn-fs').addEventListener('click', toggleFullscreen);
const btnSound = document.getElementById('btn-sound');
btnSound.addEventListener('click', () => {
  unlockSound();
  const on = toggleSound();
  btnSound.textContent = on ? 'SUNET' : 'MUT';
  btnSound.classList.toggle('manual', !on);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight' || e.key === 'PageDown') goTo(idx + 1);
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') goTo(idx - 1);
  else if (e.key === ' ') {
    e.preventDefault();
    togglePlay();
  } else if (e.key === 'r' || e.key === 'R') goTo(idx);
  else if (e.key === 'h' || e.key === 'H') presenterBar.classList.toggle('hidden-hud');
  else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
});

// ---------- Step animations ----------
// Each slide lists step times in data-steps (ms). Elements react to a step number:
//   data-show="n" appears · data-hide="n" leaves · data-tap="n[,m]" tap ripple
//   data-type="text" data-at="n" types text · data-swap="n|text" replaces text
//   data-cls="n:cls,m:-cls" adds/removes classes · data-src="n|url,m|url" swaps image
//   data-count="n|to|ms|suffix" counts a number up or down
let stepTimers = [];
let playToken = 0;
const later = (ms, fn) => stepTimers.push(setTimeout(fn, ms));
const pairs = (v) => (v || '').split(',').filter(Boolean).map((x) => x.split(/[|:]/));

function resetSlide(sec) {
  for (const el of sec.querySelectorAll('[data-step],[data-show],[data-hide],[data-tap],[data-type],[data-swap],[data-cls],[data-src],[data-count]')) {
    el.dataset.origClass ??= el.className;
    el.className = el.dataset.origClass;
    if (el.dataset.type != null) el.textContent = '';
    else if (el.dataset.swap || el.dataset.count) el.textContent = (el.dataset.origText ??= el.textContent);
    if (el.dataset.src) el.src = (el.dataset.origSrc ??= el.getAttribute('src'));
  }
}

function typeText(el, text, token) {
  el.textContent = '';
  [...text].forEach((ch, i) => later(i * 55, () => { if (token === playToken) el.textContent += ch; }));
}

function countTo(el, to, ms, suffix, token) {
  const from = parseFloat(el.textContent) || 0;
  const t0 = performance.now();
  const step = (now) => {
    if (token !== playToken) return;
    const k = Math.min(1, (now - t0) / ms);
    el.textContent = `${Math.round(from + (to - from) * (1 - (1 - k) ** 3))}${suffix}`;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function applyStep(sec, n, token) {
  const at = (attr, fn) => sec.querySelectorAll(`[${attr}]`).forEach(fn);
  let shows = false;
  at('data-show', (el) => +el.dataset.show === n && (el.classList.add('on'), (shows = true)));
  if (shows || sec.querySelector(`[data-step="${n}"]`)) sfx('sfx_player_join'); // light ding; the Betting Zone sting was too ominous here
  // Numbered callouts: the current one lights up, earlier ones get a check
  if (sec.querySelector(`[data-step="${n}"]`)) at('data-step', (el) => {
    if (+el.dataset.step === n) el.classList.add('on');
    else if (el.classList.contains('on')) el.classList.replace('on', 'done');
  });
  at('data-hide', (el) => +el.dataset.hide === n && el.classList.add('gone'));
  at('data-tap', (el) => {
    if (!el.dataset.tap.split(',').map(Number).includes(n)) return;
    el.classList.remove('tap-now');
    void el.offsetWidth;
    el.classList.add('tap-now');
    tapSfx();
  });
  at('data-at', (el) => +el.dataset.at === n && typeText(el, el.dataset.type, token));
  at('data-swap', (el) => pairs(el.dataset.swap).forEach(([k, txt]) => +k === n && (el.textContent = txt)));
  at('data-cls', (el) => pairs(el.dataset.cls).forEach(([k, c]) => {
    if (+k !== n) return;
    if (c.startsWith('-')) el.classList.remove(c.slice(1));
    else el.classList.add(c);
  }));
  at('data-src', (el) => pairs(el.dataset.src).forEach(([k, url]) => +k === n && (el.src = url)));
  at('data-count', (el) => {
    const [k, to, ms, suffix = ''] = el.dataset.count.split('|');
    if (+k === n) {
      sfx('sfx_score_inc');
      countTo(el, +to, +ms, suffix, token);
    }
  });
}

function playSlide(sec) {
  stepTimers.forEach(clearTimeout);
  stepTimers = [];
  const token = ++playToken;
  const steps = (sec.dataset.steps || '').split(',').filter(Boolean).map(Number);
  beatMs = steps.length ? steps[steps.length - 1] + HOLD_MS : BEAT_MS;
  resetSlide(sec);
  steps.forEach((ms, i) => later(ms, () => applyStep(sec, i + 1, token)));
  const realMs = runReal(sec, (ms, fn) => later(ms, () => token === playToken && fn()));
  if (realMs) beatMs = realMs + HOLD_MS + 1000;
}

// Touch swipe support on mobile
let touchStartX = 0;
document.getElementById('deck').addEventListener('touchstart', (e) => {
  touchStartX = e.changedTouches[0]?.clientX || 0;
}, { passive: true });
document.getElementById('deck').addEventListener('touchend', (e) => {
  const dx = (e.changedTouches[0]?.clientX || 0) - touchStartX;
  if (Math.abs(dx) > 48) goTo(dx < 0 ? idx + 1 : idx - 1);
}, { passive: true });

// Background: the game's own arena backdrop (spotlights over a stage floor), drawn on #tut-canvas
import('/screen/backdrop.js');

function tick(now) {
  const dt = Math.min(100, now - lastTs);
  lastTs = now;

  if (!paused) {
    elapsed += dt;
    if (elapsed >= beatMs && !manual) goTo(idx + 1);
    else elProgFill.style.width = `${Math.min(100, (elapsed / beatMs) * 100)}%`;
  }

  requestAnimationFrame(tick);
}

// Sync live room code from server so the tutorial join preview matches the active room
fetch('/api/info')
  .then((r) => (r.ok ? r.json() : null))
  .then((info) => {
    if (!info?.roomCode) return;
    const hdr = document.getElementById('tut-room-hdr');
    const code = document.getElementById('tut-room-code');
    if (hdr) hdr.textContent = `CAMERĂ ${info.roomCode}`;
    if (code) code.dataset.type = info.roomCode;
  })
  .catch(() => {});

slides[0].classList.add('active');
updateBar();
requestAnimationFrame(tick);
