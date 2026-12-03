export const INK_PALETTE = [
  "#000000",
  "#ffffff",
  "#f32938",
  "#f8e655",
  "#44d582",
  "#0046ae",
  "#ff7a1a",
  "#b54cff",
];

export const SHIRT_COLORS = [
  { hex: "#626060", name: "Charcoal", isLight: false },
  { hex: "#1a1a1e", name: "Pitch", isLight: false },
  { hex: "#f4f4f0", name: "Vintage", isLight: true },
  { hex: "#b81d2a", name: "Crimson", isLight: false },
  { hex: "#1a335c", name: "Navy", isLight: false },
  { hex: "#1f5a3d", name: "Pine", isLight: false },
  { hex: "#d9a426", name: "Mustard", isLight: true },
  { hex: "#4e2a68", name: "Plum", isLight: false },
  { hex: "#c8551e", name: "Flame", isLight: false },
  { hex: "#1a6b73", name: "Teal", isLight: false },
];

export const MAX_DRAWING_BYTES = 20480;
export const MAX_STROKE_POINTS = 1800;

export function isLightHex(hex) {
  const clean = String(hex || "#626060").replace("#", "");
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luma > 0.6;
}

function perpDistSq(p, a, b) {
  let dx = b[0] - a[0];
  let dy = b[1] - a[1];
  if (dx === 0 && dy === 0) {
    dx = p[0] - a[0];
    dy = p[1] - a[1];
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  const px = a[0] + t * dx;
  const py = a[1] + t * dy;
  return (p[0] - px) ** 2 + (p[1] - py) ** 2;
}

export function simplifyPoints(pts, epsilon = 1.2) {
  if (pts.length <= 2) return pts;
  const epsSq = epsilon * epsilon;
  let maxDist = 0;
  let idx = 0;
  const end = pts.length - 1;
  for (let i = 1; i < end; i++) {
    const d = perpDistSq(pts[i], pts[0], pts[end]);
    if (d > maxDist) {
      maxDist = d;
      idx = i;
    }
  }
  if (maxDist > epsSq) {
    const left = simplifyPoints(pts.slice(0, idx + 1), epsilon);
    const right = simplifyPoints(pts.slice(idx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[end]];
}

export function encodeDrawingPayload({ bg = "#626060", baseId = null, strokes = [] }) {
  const encoded = [];
  let totalPts = 0;

  for (const st of strokes) {
    if (!st || !st.points || st.points.length === 0) continue;
    const simplified = simplifyPoints(st.points, 1.2);
    const flat = [st.colorIdx ?? 0, Math.max(2, Math.min(24, Math.round(st.thickness || 10)))];
    for (const [rx, ry] of simplified) {
      if (totalPts >= MAX_STROKE_POINTS) break;
      flat.push(
        Math.max(0, Math.min(320, Math.round(rx))),
        Math.max(0, Math.min(320, Math.round(ry)))
      );
      totalPts++;
    }
    if (flat.length >= 4) encoded.push(flat);
    if (totalPts >= MAX_STROKE_POINTS) break;
  }

  // Fallback progressive thinning if still >20 KB
  let payload = { bg, baseId, s: encoded };
  let bytes = new TextEncoder().encode(JSON.stringify(payload)).length;
  if (bytes > MAX_DRAWING_BYTES) {
    const decimated = encoded.map((arr) => {
      if (arr.length <= 6) return arr;
      const out = [arr[0], arr[1]];
      for (let i = 2; i < arr.length; i += 4) out.push(arr[i], arr[i + 1]);
      return out;
    });
    payload = { bg, baseId, s: decimated };
    bytes = new TextEncoder().encode(JSON.stringify(payload)).length;
  }
  return { payload, bytes, totalPts };
}

/**
 * Shared quadratic midpoint curve tracer for smooth hand-drawn lines (used by both
 * live mobile drawing in play.js and shirt rendering in stroke-codec.mjs).
 */
export function traceSmoothPointPairs(ctx, points, sx = 1, sy = 1) {
  if (points.length === 0) return;
  ctx.moveTo(points[0][0] * sx, points[0][1] * sy);
  if (points.length === 1) return;
  if (points.length === 2) {
    ctx.lineTo(points[1][0] * sx, points[1][1] * sy);
    return;
  }
  for (let i = 1; i < points.length - 1; i++) {
    const cx = points[i][0] * sx;
    const cy = points[i][1] * sy;
    const mx = ((points[i][0] + points[i + 1][0]) / 2) * sx;
    const my = ((points[i][1] + points[i + 1][1]) / 2) * sy;
    ctx.quadraticCurveTo(cx, cy, mx, my);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last[0] * sx, last[1] * sy);
}

/**
 * Draw compact flat-int strokes onto a Canvas2D context with Euclidean arc-length
 * progressive reveal (`progress` in [0, 1]), mirroring AwShirt.swf DrawingCanvas._drawLines.
 */
export function drawStrokesToCanvas(ctx, strokes, width, height, progress = 1.0) {
  if (!Array.isArray(strokes) || strokes.length === 0 || progress <= 0) return;
  const sx = width / 320;
  const sy = height / 320;
  const scale = (sx + sy) / 2;

  if (progress >= 0.999) {
    for (const st of strokes) {
      if (!Array.isArray(st) || st.length < 4) continue;
      const color = INK_PALETTE[st[0]] || "#000000";
      const thick = (st[1] || 10) * scale;
      if (st.length === 4) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(st[2] * sx, st[3] * sy, thick / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.strokeStyle = color;
        ctx.lineWidth = thick;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        if (st.length === 6) {
          ctx.moveTo(st[2] * sx, st[3] * sy);
          ctx.lineTo(st[4] * sx, st[5] * sy);
        } else {
          ctx.moveTo(st[2] * sx, st[3] * sy);
          for (let i = 4; i < st.length - 2; i += 2) {
            const cx = st[i] * sx;
            const cy = st[i + 1] * sy;
            const mx = ((st[i] + st[i + 2]) / 2) * sx;
            const my = ((st[i + 1] + st[i + 3]) / 2) * sy;
            ctx.quadraticCurveTo(cx, cy, mx, my);
          }
          ctx.lineTo(st[st.length - 2] * sx, st[st.length - 1] * sy);
        }
        ctx.stroke();
      }
    }
    return;
  }

  let totalLen = 0;
  const segLens = [];
  for (const st of strokes) {
    if (!Array.isArray(st) || st.length < 4) {
      segLens.push(0);
      continue;
    }
    let slen = st.length === 4 ? 4 : 0;
    for (let i = 4; i < st.length; i += 2) {
      slen += Math.hypot(st[i] - st[i - 2], st[i + 1] - st[i - 1]);
    }
    segLens.push(slen);
    totalLen += slen;
  }
  if (totalLen <= 0) return;

  let budget = totalLen * Math.max(0, Math.min(1, progress));
  for (let idx = 0; idx < strokes.length && budget > 0; idx++) {
    const st = strokes[idx];
    if (!Array.isArray(st) || st.length < 4) continue;
    const color = INK_PALETTE[st[0]] || "#000000";
    const thick = (st[1] || 10) * scale;
    if (st.length === 4) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(st[2] * sx, st[3] * sy, thick / 2, 0, Math.PI * 2);
      ctx.fill();
      budget -= segLens[idx];
      continue;
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = thick;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(st[2] * sx, st[3] * sy);
    for (let i = 4; i < st.length && budget > 0; i += 2) {
      const x0 = st[i - 2], y0 = st[i - 1];
      const x1 = st[i], y1 = st[i + 1];
      const d = Math.hypot(x1 - x0, y1 - y0);
      if (d <= budget) {
        ctx.lineTo(x1 * sx, y1 * sy);
        budget -= d;
      } else {
        const t = d > 0 ? budget / d : 0;
        ctx.lineTo((x0 + (x1 - x0) * t) * sx, (y0 + (y1 - y0) * t) * sy);
        budget = 0;
      }
    }
    ctx.stroke();
  }
}
