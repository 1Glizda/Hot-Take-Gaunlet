/**
 * 60fps Canvas2D Synthwave Horizon Grid, Starfield & Celebration Particle Bursts
 */
const canvas = document.getElementById('bg-canvas');
const ctx = canvas.getContext('2d');

const stars = Array.from({ length: 70 }, () => ({
  x: Math.random() * 1280,
  y: Math.random() * 395,
  r: 1 + Math.random() * 2,
  sp: 0.2 + Math.random() * 0.5,
}));

const particles = [];

export function triggerBurst(cx = 640, cy = 360, palette = ['#FFE600', '#FF2488', '#00F0FF']) {
  for (let i = 0; i < 32; i++) {
    const angle = (Math.PI * 2 * i) / 32 + (Math.random() - 0.5) * 0.25;
    const speed = 2.4 + Math.random() * 6.5;
    particles.push({
      x: cx,
      y: cy,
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
  ctx.clearRect(0, 0, 1280, 720);

  // Subtle synthwave starfield
  for (const s of stars) {
    const alpha = 0.3 + 0.5 * Math.sin(t * 2.2 * s.sp + s.x);
    ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(2)})`;
    ctx.fillRect(s.x, s.y, s.r, s.r);
  }

  // Horizon perspective grid
  const hy = 414;
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 36, 136, 0.26)';
  ctx.lineWidth = 1.6;
  for (let i = -14; i <= 14; i++) {
    ctx.beginPath();
    ctx.moveTo(640 + i * 24, hy);
    ctx.lineTo(640 + i * 172, 720);
    ctx.stroke();
  }

  const scroll = (t * 0.42) % 1;
  for (let i = 0; i < 12; i++) {
    const p = (i + scroll) / 12;
    const y = hy + p * p * (720 - hy);
    ctx.strokeStyle = `rgba(0, 240, 255, ${(0.08 + p * 0.30).toFixed(2)})`;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1280, y);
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
