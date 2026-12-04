/**
 * 60fps Animated Dojo Island Atmosphere (Sakura Petals, Snowflakes, Arena Embers & Sunbeams)
 * Shared by Tee K.O. /screen and /tutorial/ (zero external deps, respects prefers-reduced-motion)
 */
export function mountDojoFx(canvas) {
  if (!canvas) return { setMood() {}, burst() {} };
  const ctx = canvas.getContext("2d");
  if (!ctx) return { setMood() {}, burst() {} };

  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches || false;
  let W = 1280;
  let H = 720;
  let mood = "sakura"; // "sakura" | "snow" | "arena" | "island"

  function resize() {
    const parent = canvas.parentElement;
    W = Math.max(320, Math.round(parent?.clientWidth || window.innerWidth));
    H = Math.max(240, Math.round(parent?.clientHeight || window.innerHeight));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
  }
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", resize);
  resize();

  const motes = Array.from({ length: 42 }, () => ({
    x: Math.random(),
    y: Math.random(),
    size: 4 + Math.random() * 6,
    speed: 0.018 + Math.random() * 0.032,
    sway: 0.4 + Math.random() * 1.4,
    phase: Math.random() * Math.PI * 2,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 1.4,
  }));

  const sparks = [];

  function setMood(next = "sakura") {
    if (next === "snow" || next === "arena" || next === "island" || next === "sakura" || next === "jade" || next === "none") {
      mood = next;
    } else {
      mood = "sakura";
    }
  }

  function burst(xRatio = 0.5, yRatio = 0.5, color = "#FFD23F") {
    if (reduced) return;
    const px = xRatio * W;
    const py = yRatio * H;
    for (let i = 0; i < 22; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 2.5 + Math.random() * 6;
      sparks.push({
        x: px,
        y: py,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 1.5,
        r: 2 + Math.random() * 3.5,
        color: i % 2 === 0 ? color : "#FFFFFF",
        life: 1,
      });
    }
  }

  let t = 0;
  let last = performance.now();

  function tick(now) {
    requestAnimationFrame(tick);
    if (document.hidden) {
      last = now;
      return;
    }
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!reduced) t += dt;

    ctx.clearRect(0, 0, W, H);
    if (mood === "none") return;

    // 1. ARENA ONLY: Rotating martial-arts sunburst speed-rays
    if (mood === "arena") {
      ctx.save();
      const cx = W * 0.5;
      const cy = H * 0.5;
      const maxR = Math.hypot(W, H) * 0.72;
      const rayCount = 16;
      const baseAngle = reduced ? 0 : t * 0.14;
      ctx.translate(cx, cy);
      ctx.rotate(baseAngle);
      ctx.fillStyle = "rgba(243, 41, 56, 0.12)";
      const step = (Math.PI * 2) / rayCount;
      for (let i = 0; i < rayCount; i++) {
        const a0 = i * step;
        const a1 = a0 + step * 0.4;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, maxR, a0, a1);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    } else if (mood === "sakura" || mood === "island") {
      // 2. SAKURA / ISLAND: Soft swaying warm sunbeams
      ctx.save();
      const swayA = reduced ? 0.28 : 0.24 + Math.sin(t * 0.26) * 0.09;
      const swayB = reduced ? 0.72 : 0.76 + Math.cos(t * 0.22) * 0.09;
      const drawShaft = (ox, tx, col) => {
        const g = ctx.createLinearGradient(ox, 0, tx, H);
        g.addColorStop(0, col);
        g.addColorStop(1, "rgba(11, 18, 32, 0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(ox - W * 0.04, 0);
        ctx.lineTo(ox + W * 0.08, 0);
        ctx.lineTo(tx + W * 0.14, H);
        ctx.lineTo(tx - W * 0.14, H);
        ctx.closePath();
        ctx.fill();
      };
      drawShaft(W * 0.16, W * swayA, "rgba(255, 210, 63, 0.075)");
      drawShaft(W * 0.84, W * swayB, "rgba(255, 224, 236, 0.06)");
      ctx.restore();
    } else if (mood === "snow") {
      // 3. SNOW DOJO: Crisp diagonal icy wind streaks
      ctx.save();
      ctx.strokeStyle = "rgba(143, 248, 255, 0.09)";
      ctx.lineWidth = 2;
      for (let i = 0; i < 6; i++) {
        const prog = ((t * 0.22 + i * 0.17) % 1);
        const y = H * (0.12 + i * 0.14);
        const x = prog * (W + 360) - 180;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 170, y + 26);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (reduced) return;

    // Distinct biome particles
    for (const m of motes) {
      if (mood === "arena") {
        // Rising crimson & gold embers
        m.y -= m.speed * 1.4 * dt * 2.2;
        m.x += Math.sin(t * m.sway + m.phase) * 0.015 * dt;
        if (m.y < -0.05) { m.y = 1.05; m.x = Math.random(); }
      } else if (mood === "jade") {
        // Organic bobbing spirit/swamp fireflies
        m.x += Math.sin(t * m.sway * 0.7 + m.phase) * 0.018 * dt;
        m.y += Math.cos(t * m.sway * 0.5 + m.phase) * 0.014 * dt;
        if (m.x < 0.02) m.x = 0.98;
        if (m.x > 0.98) m.x = 0.02;
        if (m.y < 0.04) m.y = 0.96;
        if (m.y > 0.96) m.y = 0.04;
      } else {
        // Drifting sakura petals or snowflakes
        m.y += m.speed * dt * 1.9;
        m.x += (mood === "snow" ? 0.02 : 0.026) * dt + Math.sin(t * m.sway + m.phase) * 0.018 * dt;
        if (m.y > 1.06) { m.y = -0.05; m.x = Math.random(); }
        if (m.x > 1.06) m.x = -0.05;
        if (m.x < -0.06) m.x = 1.05;
      }
      m.rot += m.vrot * dt;

      const px = m.x * W;
      const py = m.y * H;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(m.rot);

      if (mood === "arena") {
        ctx.globalAlpha = 0.68;
        ctx.fillStyle = m.phase > Math.PI ? "#FFD23F" : "#F32938";
        ctx.beginPath();
        ctx.arc(0, 0, m.size * 0.36, 0, Math.PI * 2);
        ctx.fill();
      } else if (mood === "jade") {
        const pulse = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2.4 + m.phase));
        ctx.globalAlpha = pulse;
        ctx.fillStyle = m.phase > Math.PI ? "#B8FF61" : "#8FF8FF";
        ctx.beginPath();
        ctx.arc(0, 0, m.size * 0.44, 0, Math.PI * 2);
        ctx.fill();
      } else if (mood === "snow") {
        ctx.globalAlpha = 0.56;
        ctx.fillStyle = "#E0F7FF";
        ctx.beginPath();
        ctx.arc(0, 0, m.size * 0.34, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.globalAlpha = 0.56;
        ctx.fillStyle = m.phase > Math.PI ? "#FFB7D5" : "#FFD6E7";
        ctx.beginPath();
        ctx.ellipse(0, 0, m.size * 0.72, m.size * 0.36, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Impact sparks
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.x += sp.vx;
      sp.y += sp.vy;
      sp.vy += 0.14;
      sp.life -= 0.032;
      if (sp.life <= 0) {
        sparks.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = sp.life;
      ctx.fillStyle = sp.color;
      ctx.fillRect(sp.x - sp.r / 2, sp.y - sp.r / 2, sp.r, sp.r);
      ctx.restore();
    }
  }

  requestAnimationFrame(tick);
  return { setMood, burst };
}
