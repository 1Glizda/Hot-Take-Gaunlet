/**
 * Interactive Tactile Galaxy-Vaporwave Tutorial Controller
 * Supports auto-advance, keyboard navigation, touch swipe, and crisp vector starfield.
 */

const slides = Array.from(document.querySelectorAll('.slide'));
const elReadout = document.getElementById('chapter-readout');
const elDots = document.getElementById('dots');
const elProgFill = document.getElementById('prog-fill');
const btnPrev = document.getElementById('btn-prev');
const btnNext = document.getElementById('btn-next');
const btnAuto = document.getElementById('btn-auto');

const BEAT_MS = 6500;
let idx = 0;
let autoPlay = true;
let elapsed = 0;
let lastTs = performance.now();

// Build chapter indicator dots
slides.forEach((s, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'dot';
  b.setAttribute('aria-label', `Pasul ${i + 1}: ${s.dataset.title || ''}`);
  b.addEventListener('click', () => goTo(i));
  elDots.appendChild(b);
});

const dotBtns = Array.from(elDots.querySelectorAll('.dot'));

function goTo(nextIdx) {
  idx = (nextIdx + slides.length) % slides.length;
  elapsed = 0;
  slides.forEach((s, i) => s.classList.toggle('active', i === idx));
  dotBtns.forEach((d, i) => d.classList.toggle('active', i === idx));
  const num = String(idx + 1).padStart(2, '0');
  const tot = String(slides.length).padStart(2, '0');
  elReadout.textContent = `${num} / ${tot} · ${slides[idx].dataset.title || ''}`;
  elProgFill.style.width = '0%';
}

function toggleAuto() {
  autoPlay = !autoPlay;
  btnAuto.textContent = autoPlay ? 'AUTO: ON' : 'AUTO: OFF';
  btnAuto.classList.toggle('active', autoPlay);
  if (!autoPlay) elProgFill.style.width = `${((idx + 1) / slides.length) * 100}%`;
}

btnPrev.addEventListener('click', () => goTo(idx - 1));
btnNext.addEventListener('click', () => goTo(idx + 1));
btnAuto.addEventListener('click', toggleAuto);

window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight' || e.key === 'PageDown') goTo(idx + 1);
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') goTo(idx - 1);
  else if (e.key === ' ') {
    e.preventDefault();
    toggleAuto();
  }
});

// Touch swipe support on mobile
let touchStartX = 0;
document.getElementById('deck').addEventListener('touchstart', (e) => {
  touchStartX = e.changedTouches[0]?.clientX || 0;
}, { passive: true });
document.getElementById('deck').addEventListener('touchend', (e) => {
  const dx = (e.changedTouches[0]?.clientX || 0) - touchStartX;
  if (Math.abs(dx) > 48) goTo(dx < 0 ? idx + 1 : idx - 1);
}, { passive: true });

// Crisp grain-free vector starfield & synthwave horizon canvas
const canvas = document.getElementById('tut-canvas');
const ctx = canvas.getContext('2d');
let W = window.innerWidth;
let H = window.innerHeight;

const stars = Array.from({ length: 90 }, () => ({
  u: Math.random(),
  v: Math.random() * 0.6,
  r: 0.8 + Math.random() * 1.6,
  sp: 0.25 + Math.random() * 0.6,
  hue: Math.random() < 0.22 ? '#67E8F9' : Math.random() < 0.36 ? '#F472B6' : '#FFFFFF',
}));

function resize() {
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = W;
  canvas.height = H;
}
window.addEventListener('resize', resize);
resize();

let t = 0;
function tick(now) {
  const dt = Math.min(100, now - lastTs);
  lastTs = now;
  t += dt / 1000;

  if (autoPlay) {
    elapsed += dt;
    if (elapsed >= BEAT_MS) {
      goTo(idx + 1);
    } else {
      elProgFill.style.width = `${Math.min(100, (elapsed / BEAT_MS) * 100)}%`;
    }
  }

  ctx.clearRect(0, 0, W, H);
  for (const s of stars) {
    ctx.globalAlpha = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(t * 2.0 * s.sp + s.u * 40));
    ctx.fillStyle = s.hue;
    ctx.beginPath();
    ctx.arc(s.u * W, s.v * H, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const hy = Math.round(H * 0.64);
  const cx = W / 2;
  ctx.save();
  ctx.strokeStyle = 'rgba(217, 62, 157, 0.2)';
  ctx.lineWidth = 1.2;
  for (let i = -14; i <= 14; i++) {
    ctx.beginPath();
    ctx.moveTo(cx + i * (W * 0.022), hy);
    ctx.lineTo(cx + i * (W * 0.14), H);
    ctx.stroke();
  }
  const scroll = (t * 0.26) % 1;
  for (let i = 0; i < 10; i++) {
    const p = (i + scroll) / 10;
    const y = hy + p * p * (H - hy);
    ctx.strokeStyle = `rgba(103, 232, 249, ${(0.05 + p * 0.2).toFixed(2)})`;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();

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
    if (code) code.textContent = info.roomCode;
  })
  .catch(() => {});

goTo(0);
requestAnimationFrame(tick);
