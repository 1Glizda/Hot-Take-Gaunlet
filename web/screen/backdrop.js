/**
 * 60fps tournament-arena backdrop: a lighting truss whose spotlights sweep a glossy stage floor,
 * tinted per game phase; plus collision sparks, shockwave rings and celebration confetti.
 * Used by /screen (#bg-canvas) and the tutorial (#tut-canvas).
 */
const canvas = document.getElementById('bg-canvas') || document.getElementById('tut-canvas');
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

// Spotlights hung on the truss: x position (share of width), resting tilt, sweep phase
const LAMPS = [
  { u: 0.1, tilt: 0.42, ph: 0 },
  { u: 0.34, tilt: 0.16, ph: 1.7 },
  { u: 0.66, tilt: -0.16, ph: 3.1 },
  { u: 0.9, tilt: -0.42, ph: 4.4 },
];

// The arena sits under the night sky: stars over the back wall, an occasional shooting star
const stars = Array.from({ length: 110 }, () => ({
  u: Math.random(),
  v: 0.08 + Math.random() * 0.54,
  r: 0.6 + Math.random() * 1.6,
  sp: 0.25 + Math.random() * 0.65,
  hue: Math.random() < 0.2 ? '#67E8F9' : Math.random() < 0.35 ? '#F472B6' : '#FFFFFF',
}));
const comets = [];
let nextCometAt = 3;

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

  const pal = MOOD_PALETTES[currentMood] || MOOD_PALETTES.lobby;
  const cx = W / 2;
  const floorY = Math.round(H * 0.64); // where the back wall meets the stage floor
  const trussY = H * 0.055;

  for (const s of stars) {
    ctx.globalAlpha = reducedMotion ? 0.4 : 0.18 + 0.5 * (0.5 + 0.5 * Math.sin(t * 2 * s.sp + s.u * 40));
    ctx.fillStyle = s.hue;
    ctx.beginPath();
    ctx.arc(s.u * W, s.v * H, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (!reducedMotion && t >= nextCometAt) {
    nextCometAt = t + 5 + Math.random() * 6;
    comets.push({ x: W * (0.15 + Math.random() * 0.7), y: H * (0.1 + Math.random() * 0.2), vx: (Math.random() < 0.5 ? 1 : -1) * (280 + Math.random() * 180), vy: 90 + Math.random() * 75, life: 1 });
  }
  for (let i = comets.length - 1; i >= 0; i--) {
    const c = comets[i];
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    c.life -= dt * 1.65;
    if (c.life <= 0) { comets.splice(i, 1); continue; }
    const tail = ctx.createLinearGradient(c.x, c.y, c.x - c.vx * 0.14, c.y - c.vy * 0.14);
    tail.addColorStop(0, `rgba(255, 255, 255, ${(c.life * 0.7).toFixed(2)})`);
    tail.addColorStop(1, 'rgba(103, 232, 249, 0)');
    ctx.strokeStyle = tail;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(c.x - c.vx * 0.14, c.y - c.vy * 0.14);
    ctx.stroke();
  }

  // Glossy stage floor, darker towards the camera
  const floor = ctx.createLinearGradient(0, floorY, 0, H);
  floor.addColorStop(0, '#171130');
  floor.addColorStop(1, '#07050F');
  ctx.fillStyle = floor;
  ctx.fillRect(0, floorY, W, H - floorY);
  const [gr, gg, gb] = pal.gridB;
  const edge = ctx.createLinearGradient(0, 0, W, 0);
  edge.addColorStop(0, `rgba(${gr}, ${gg}, ${gb}, 0)`);
  edge.addColorStop(0.5, `rgba(${gr}, ${gg}, ${gb}, 0.32)`);
  edge.addColorStop(1, `rgba(${gr}, ${gg}, ${gb}, 0)`);
  ctx.fillStyle = edge;
  ctx.fillRect(0, floorY - 1, W, 2);

  // Raised round stage in the middle of the floor, its rim in the phase colour
  const stageY = H * 0.86;
  const rx = W * 0.4;
  const ry = H * 0.1;
  const top = ctx.createRadialGradient(cx, stageY, 0, cx, stageY, rx);
  top.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
  top.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.save();
  ctx.translate(cx, stageY);
  ctx.scale(1, ry / rx);
  ctx.fillStyle = top;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  const rimPulse = reducedMotion ? 1 : 0.85 + 0.15 * Math.sin(t * 1.6);
  ctx.save();
  ctx.globalAlpha = rimPulse;
  ctx.strokeStyle = pal.gridA;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, stageY, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = rimPulse * 0.45;
  ctx.beginPath();
  ctx.ellipse(cx, stageY, rx * 0.72, ry * 0.72, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Spotlight beams from the truss down to the floor, sweeping slowly; light adds up where they cross
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const sweep = t * 0.32 * gridSpeedMult;
  LAMPS.forEach((lamp, i) => {
    const lx = lamp.u * W;
    const ang = lamp.tilt + (reducedMotion ? 0 : Math.sin(sweep + lamp.ph) * 0.22);
    const hitY = H * (0.74 + 0.08 * ((i + 1) % 2));
    const hitX = lx + Math.tan(ang) * (hitY - trussY);
    const color = i % 2 ? pal.beamB : pal.beamA;
    const beam = ctx.createLinearGradient(lx, trussY, hitX, hitY);
    beam.addColorStop(0, color);
    beam.addColorStop(1, 'rgba(11, 8, 24, 0)');
    ctx.fillStyle = beam;
    const spread = W * 0.075;
    ctx.beginPath();
    ctx.moveTo(lx - 5, trussY);
    ctx.lineTo(lx + 5, trussY);
    ctx.lineTo(hitX + spread, hitY);
    ctx.lineTo(hitX - spread, hitY);
    ctx.closePath();
    ctx.fill();
    // Pool of light where the beam lands
    ctx.save();
    ctx.translate(hitX, hitY);
    ctx.scale(1, 0.22);
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, spread * 1.5);
    pool.addColorStop(0, color);
    pool.addColorStop(1, 'rgba(11, 8, 24, 0)');
    ctx.fillStyle = pool;
    ctx.beginPath();
    ctx.arc(0, 0, spread * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
  // Low haze hanging over the floor catches the light
  // (an ellipse squashed flat, so it fades out on every side with no hard edge)
  ctx.save();
  ctx.translate(cx, floorY);
  ctx.scale(1, 0.32);
  const haze = ctx.createRadialGradient(0, 0, 0, 0, 0, W * 0.55);
  haze.addColorStop(0, 'rgba(255, 255, 255, 0.06)');
  haze.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = haze;
  ctx.beginPath();
  ctx.arc(0, 0, W * 0.55, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.restore();

  // The truss itself and the lamp heads
  ctx.fillStyle = '#05040B';
  ctx.fillRect(0, trussY - 5, W, 10);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, trussY - 5);
    ctx.lineTo(x + 11, trussY + 5);
    ctx.lineTo(x + 22, trussY - 5);
    ctx.stroke();
  }
  for (const lamp of LAMPS) {
    const lx = lamp.u * W;
    ctx.fillStyle = '#0B0A14';
    ctx.fillRect(lx - 11, trussY, 22, 14);
    ctx.fillStyle = 'rgba(255, 248, 225, 0.85)';
    ctx.beginPath();
    ctx.ellipse(lx, trussY + 14, 8, 3, 0, 0, Math.PI * 2);
    ctx.fill();
  }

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
