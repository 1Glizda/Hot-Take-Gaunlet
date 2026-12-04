/**
 * 60fps Full-Viewport Grain-Free Galaxy Starfield, Synthwave Horizon Grid,
 * Collision Seam Sparks, Shockwave Rings & Celebration Confetti
 */
const canvas = document.getElementById('bg-canvas');
const ctx = canvas.getContext('2d');

const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || false;

let W = 1280;
let H = 720;
let gridSpeedMult = 1.0;
let currentMood = 'lobby';

const MOOD_PALETTES = {
  lobby:    { beamA: 'rgba(217, 62, 157, 0.14)', beamB: 'rgba(56, 189, 248, 0.14)', gridA: 'rgba(217, 62, 157, 0.26)', gridB: [103, 232, 249] },
  stage1:   { beamA: 'rgba(56, 189, 248, 0.16)', beamB: 'rgba(192, 132, 252, 0.14)', gridA: 'rgba(129, 140, 248, 0.28)', gridB: [103, 232, 249] },
  writing:  { beamA: 'rgba(217, 62, 157, 0.16)', beamB: 'rgba(167, 139, 250, 0.14)', gridA: 'rgba(217, 62, 157, 0.28)', gridB: [196, 181, 253] },
  predict:  { beamA: 'rgba(252, 211, 77, 0.15)', beamB: 'rgba(244, 63, 94, 0.16)', gridA: 'rgba(244, 63, 94, 0.28)', gridB: [252, 211, 77] },
  twist:    { beamA: 'rgba(244, 63, 94, 0.2)',   beamB: 'rgba(192, 132, 252, 0.18)', gridA: 'rgba(244, 63, 94, 0.34)', gridB: [244, 114, 182] },
  battle:   { beamA: 'rgba(217, 62, 157, 0.22)', beamB: 'rgba(56, 189, 248, 0.22)', gridA: 'rgba(217, 62, 157, 0.32)', gridB: [56, 189, 248] },
  overtime: { beamA: 'rgba(244, 63, 94, 0.26)',  beamB: 'rgba(252, 211, 77, 0.24)', gridA: 'rgba(251, 113, 133, 0.38)', gridB: [252, 211, 77] },
  winner:   { beamA: 'rgba(252, 211, 77, 0.22)', beamB: 'rgba(52, 211, 153, 0.16)', gridA: 'rgba(252, 211, 77, 0.3)', gridB: [52, 211, 153] },
};

const stars = Array.from({ length: 120 }, () => ({
  u: Math.random(),
  v: Math.random() * 0.56,
  r: 0.7 + Math.random() * 1.9,
  sp: 0.25 + Math.random() * 0.65,
  hue: Math.random() < 0.2 ? '#67E8F9' : Math.random() < 0.35 ? '#F472B6' : '#FFFFFF',
}));

const comets = [];
let nextCometAt = 2.4;

function resizeCanvas() {
  const vw = window.visualViewport?.width || window.innerWidth;
  const vh = window.visualViewport?.height || window.innerHeight;
  W = vw >= 960 && vh >= 560 ? Math.round(vw) : 1280;
  H = vw >= 960 && vh >= 560 ? Math.round(vh) : 720;
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
}
window.addEventListener('resize', resizeCanvas);
window.addEventListener('orientationchange', resizeCanvas);
window.visualViewport?.addEventListener('resize', resizeCanvas);
resizeCanvas();

const particles = [];
const rings = [];

export function setBackdropSpeed(mult = 1.0) {
  gridSpeedMult = Math.max(0.5, Math.min(3.5, Number(mult) || 1.0));
}

export function setBackdropMood(mood = 'lobby') {
  currentMood = MOOD_PALETTES[mood] ? mood : 'lobby';
}

export function triggerClash(xRatio = 0.5, accent = '#FCD34D') {
  if (reducedMotion) return;
  const px = Math.max(0.18, Math.min(0.82, xRatio)) * W;
  const py = H * 0.54;
  rings.push({ x: px, y: py, r: 16, maxR: 130, life: 1.0, color: accent });
  const palette = [accent, '#FCD34D', '#FFFFFF'];
  for (let i = 0; i < 18; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 3.2 + Math.random() * 7.5;
    particles.push({
      x: px,
      y: py,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 1.5,
      size: 2.5 + Math.random() * 3.5,
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 0.3,
      color: palette[i % palette.length],
      life: 1.0,
      decay: 0.032 + Math.random() * 0.025,
      shape: 'spark',
    });
  }
}

export function triggerBurst(cx = 640, cy = 360, palette = ['#FCD34D', '#D93E9D', '#67E8F9', '#34D399']) {
  if (reducedMotion) return;
  const px = (cx / 1280) * W;
  const py = (cy / 720) * H;
  rings.push({ x: px, y: py, r: 22, maxR: 220, life: 1.0, color: palette[0] || '#FCD34D' });
  for (let i = 0; i < 46; i++) {
    const angle = (Math.PI * 2 * i) / 46 + (Math.random() - 0.5) * 0.28;
    const speed = 3.2 + Math.random() * 8.5;
    particles.push({
      x: px,
      y: py,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2.2,
      size: 4 + Math.random() * 5,
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 0.25,
      color: palette[i % palette.length],
      life: 1.0,
      decay: 0.014 + Math.random() * 0.015,
      shape: i % 3 === 0 ? 'spark' : 'confetti',
    });
  }
}

window.tvBackdrop = { burst: triggerBurst, clash: triggerClash, setSpeed: setBackdropSpeed, setMood: setBackdropMood };

let t = 0;
let lastNow = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) {
    lastNow = now;
    return;
  }
  const dt = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;
  if (!reducedMotion) t += dt;

  ctx.clearRect(0, 0, W, H);

  // Crisp vector galaxy starfield
  for (const s of stars) {
    const alpha = reducedMotion
      ? 0.45
      : 0.22 + 0.58 * (0.5 + 0.5 * Math.sin(t * 2.0 * s.sp + s.u * 40));
    ctx.globalAlpha = alpha;
    ctx.fillStyle = s.hue;
    ctx.beginPath();
    ctx.arc(s.u * W, s.v * H, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Occasional subtle diagonal shooting star in upper galaxy
  if (!reducedMotion && t >= nextCometAt) {
    nextCometAt = t + 4.5 + Math.random() * 5.5;
    comets.push({
      x: W * (0.15 + Math.random() * 0.7),
      y: H * (0.04 + Math.random() * 0.22),
      vx: (Math.random() < 0.5 ? 1 : -1) * (280 + Math.random() * 180),
      vy: 90 + Math.random() * 75,
      life: 1.0,
    });
  }
  for (let i = comets.length - 1; i >= 0; i--) {
    const c = comets[i];
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    c.life -= dt * 1.65;
    if (c.life <= 0) {
      comets.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.globalAlpha = c.life * 0.7;
    const grad = ctx.createLinearGradient(c.x, c.y, c.x - c.vx * 0.14, c.y - c.vy * 0.14);
    grad.addColorStop(0, '#FFFFFF');
    grad.addColorStop(1, 'rgba(103, 232, 249, 0)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(c.x - c.vx * 0.14, c.y - c.vy * 0.14);
    ctx.stroke();
    ctx.restore();
  }

  // Sweeping televised arena spotlights (mood-reactive)
  const pal = MOOD_PALETTES[currentMood] || MOOD_PALETTES.lobby;
  const hy = Math.round(H * 0.575);
  const cx = W / 2;
  ctx.save();
  const swayA = reducedMotion ? 0.34 : 0.32 + Math.sin(t * 0.42) * 0.14;
  const swayB = reducedMotion ? 0.66 : 0.68 - Math.cos(t * 0.38) * 0.14;
  const drawSpot = (ox, tx, color) => {
    const g = ctx.createLinearGradient(ox, 0, tx, H * 0.85);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(11, 8, 24, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(ox, -20);
    ctx.lineTo(tx - W * 0.13, H * 0.88);
    ctx.lineTo(tx + W * 0.13, H * 0.88);
    ctx.closePath();
    ctx.fill();
  };
  drawSpot(W * 0.08, W * swayA, pal.beamA);
  drawSpot(W * 0.92, W * swayB, pal.beamB);

  // Vaporwave horizon sunset glow + crisp retro-sliced solar disc
  const sunR = Math.min(W, H) * 0.15;
  const sunGrad = ctx.createRadialGradient(cx, hy, 10, cx, hy, Math.max(W * 0.28, 280));
  sunGrad.addColorStop(0, 'rgba(252, 211, 77, 0.24)');
  sunGrad.addColorStop(0.42, 'rgba(184, 30, 116, 0.2)');
  sunGrad.addColorStop(1, 'rgba(11, 8, 24, 0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, hy - 280, W, 300);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, hy);
  ctx.clip();
  const discGrad = ctx.createLinearGradient(cx, hy - sunR, cx, hy);
  discGrad.addColorStop(0, 'rgba(252, 211, 77, 0.36)');
  discGrad.addColorStop(0.55, 'rgba(217, 62, 157, 0.28)');
  discGrad.addColorStop(1, 'rgba(184, 30, 116, 0.18)');
  ctx.fillStyle = discGrad;
  ctx.beginPath();
  ctx.arc(cx, hy + sunR * 0.08, sunR, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
  // Clean horizontal horizon slices through lower half of solar disc
  ctx.fillStyle = '#0D091F';
  for (let s = 0; s < 5; s++) {
    const sy = hy - (s + 1) * (sunR * 0.115);
    const sh = 1.6 + (4 - s) * 0.95;
    ctx.fillRect(cx - sunR, sy, sunR * 2, sh);
  }
  ctx.restore();

  ctx.strokeStyle = pal.gridA;
  ctx.lineWidth = 1.3;
  const cols = 16;
  for (let i = -cols; i <= cols; i++) {
    ctx.beginPath();
    ctx.moveTo(cx + i * (W * 0.02), hy);
    ctx.lineTo(cx + i * (W * 0.145), H);
    ctx.stroke();
  }

  const [gr, gg, gb] = pal.gridB;
  const scroll = (t * 0.32 * gridSpeedMult) % 1;
  for (let i = 0; i < 12; i++) {
    const p = (i + scroll) / 12;
    const y = hy + p * p * (H - hy);
    ctx.strokeStyle = `rgba(${gr}, ${gg}, ${gb}, ${(0.06 + p * 0.25).toFixed(2)})`;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();

  // Expanding shockwave rings
  for (let i = rings.length - 1; i >= 0; i--) {
    const rg = rings[i];
    rg.r += (rg.maxR - rg.r) * 0.14;
    rg.life -= 0.045;
    if (rg.life <= 0) {
      rings.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.globalAlpha = Math.max(0, rg.life * 0.7);
    ctx.strokeStyle = rg.color;
    ctx.lineWidth = 2.5 * rg.life;
    ctx.beginPath();
    ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Celebration confetti & collision sparks
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy += p.shape === 'spark' ? 0.18 : 0.12;
    p.vx *= 0.985;
    p.rot += p.vrot;
    p.life -= p.decay;
    if (p.life <= 0) {
      particles.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    if (p.shape === 'confetti') {
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size * 0.55);
    } else {
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

requestAnimationFrame(frame);
