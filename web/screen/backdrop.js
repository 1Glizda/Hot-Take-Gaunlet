/**
 * 60fps Full-Viewport Grain-Free Galaxy Starfield, Synthwave Horizon Grid & Particle Bursts
 */
const canvas = document.getElementById('bg-canvas');
const ctx = canvas.getContext('2d');

let W = 1280;
let H = 720;

const stars = Array.from({ length: 110 }, () => ({
  u: Math.random(),
  v: Math.random() * 0.56,
  r: 0.8 + Math.random() * 1.8,
  sp: 0.25 + Math.random() * 0.65,
  hue: Math.random() < 0.2 ? '#67E8F9' : Math.random() < 0.35 ? '#F472B6' : '#FFFFFF',
}));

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

export function triggerBurst(cx = W / 2, cy = H / 2, palette = ['#FCD34D', '#D93E9D', '#67E8F9']) {
  const px = (cx / 1280) * W;
  const py = (cy / 720) * H;
  for (let i = 0; i < 32; i++) {
    const angle = (Math.PI * 2 * i) / 32 + (Math.random() - 0.5) * 0.25;
    const speed = 2.4 + Math.random() * 6.5;
    particles.push({
      x: px,
      y: py,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 1.2,
      size: 3 + Math.random() * 5,
      color: palette[i % palette.length],
      life: 1.0,
      decay: 0.018 + Math.random() * 0.018,
    });
  }
}

window.tvBackdrop = { burst: triggerBurst };

let t = 0;
function frame() {
  t += 0.016;
  ctx.clearRect(0, 0, W, H);

  // Crisp vector galaxy starfield (zero raster grain)
  for (const s of stars) {
    const alpha = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2.0 * s.sp + s.u * 40));
    ctx.globalAlpha = alpha;
    ctx.fillStyle = s.hue;
    ctx.beginPath();
    ctx.arc(s.u * W, s.v * H, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Vaporwave horizon sunset & perspective grid
  const hy = Math.round(H * 0.575);
  const cx = W / 2;
  ctx.save();

  const sunGrad = ctx.createRadialGradient(cx, hy, 10, cx, hy, Math.max(W * 0.26, 260));
  sunGrad.addColorStop(0, 'rgba(252, 211, 77, 0.22)');
  sunGrad.addColorStop(0.42, 'rgba(184, 30, 116, 0.2)');
  sunGrad.addColorStop(1, 'rgba(11, 8, 24, 0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, hy - 260, W, 280);

  ctx.strokeStyle = 'rgba(217, 62, 157, 0.26)';
  ctx.lineWidth = 1.3;
  const cols = 16;
  for (let i = -cols; i <= cols; i++) {
    ctx.beginPath();
    ctx.moveTo(cx + i * (W * 0.02), hy);
    ctx.lineTo(cx + i * (W * 0.145), H);
    ctx.stroke();
  }

  const scroll = (t * 0.32) % 1;
  for (let i = 0; i < 12; i++) {
    const p = (i + scroll) / 12;
    const y = hy + p * p * (H - hy);
    ctx.strokeStyle = `rgba(103, 232, 249, ${(0.06 + p * 0.24).toFixed(2)})`;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();

  // Celebration particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy += 0.14;
    p.life -= p.decay;
    if (p.life <= 0) {
      particles.splice(i, 1);
      continue;
    }
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x, p.y, p.size, p.size);
  }
  ctx.globalAlpha = 1;

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
