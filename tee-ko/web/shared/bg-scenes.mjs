/**
 * Background setter shared by Tee K.O. /screen and /tutorial/.
 * Biomes (sakura, jungle, swamp, snow, spirit) are drawn as animated SVG scenes; every other
 * background stays an image animated by bg-motion.css. Animations live in bg-motion.css (.bs-*).
 */

// data-bg key: "./backgrounds/biome-snow.webp" -> "snow", "arena-r2.webp" -> "arena"
export const bgKey = (url) =>
  String(url || "").split("/").pop().replace(/\.\w+$/, "").replace(/^biome-/, "").replace(/^arena-r\d+$/, "arena");

const SVG_NS = "http://www.w3.org/2000/svg";

// Deterministic randomness so a scene looks the same on every screen.
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const f1 = (n) => Math.round(n * 10) / 10;
const anim = (d, dl) => `style="--d:${f1(d)}s;--dl:${f1(-dl)}s"`;

// Union of circles with one clean outline: stroked copy underneath, fill copy on top.
function blob(circles, fill, line, sw = 10, extra = "") {
  const cs = circles.map(([x, y, r]) => `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}"/>`).join("");
  return `<g ${extra}><g fill="${line}" stroke="${line}" stroke-width="${sw}">${cs}</g><g fill="${fill}">${cs}</g></g>`;
}
function cloud(x, y, s, fill, line) {
  return blob([[x, y, 46 * s], [x + 55 * s, y - 22 * s, 58 * s], [x + 120 * s, y - 6 * s, 50 * s], [x + 170 * s, y + 8 * s, 36 * s], [x + 60 * s, y + 18 * s, 44 * s]], fill, line, 8);
}
// Ground band with diagonal ink hatching (not halftone dots: those were everywhere).
function hatchedGround(id, ground, line, top, pitch = 22) {
  return `<defs><pattern id="${id}" width="${pitch}" height="${pitch}" patternUnits="userSpaceOnUse"><path d="M-2 ${pitch + 2} L${pitch + 2} -2" stroke="${line}" stroke-width="${f1(pitch * 0.14)}" stroke-linecap="round"/></pattern></defs>
  <rect x="-20" y="${top}" width="1640" height="${920 - top}" fill="${ground}"/>
  <rect class="bs-dots" x="-60" y="${top}" width="1720" height="${960 - top}" fill="url(#${id})" style="--p:${pitch}px"/>`;
}
function sky(id, top, bottom) {
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs><rect width="1600" height="900" fill="url(#${id})"/>`;
}
function glow(id, color) {
  return `<defs><radialGradient id="${id}"><stop offset="0" stop-color="${color}" stop-opacity="0.9"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>`;
}
// Particles falling from the top; the wrapper sets the lane, the child animates.
function fallers(r, n, shape, dMin, dMax) {
  let out = "";
  for (let i = 0; i < n; i++) {
    out += `<g transform="translate(${f1(r() * 1900)} 0)"><g class="bs-fall" ${anim(dMin + r() * (dMax - dMin), r() * dMax)}>${shape(r)}</g></g>`;
  }
  return out;
}

function sakura() {
  const r = rng(11);
  const L = "#4b2a86";
  const branches = [
    "M1700 560 C1480 470 1320 300 1110 250",
    "M1320 330 C1160 200 950 150 690 180",
    "M1110 250 C990 300 870 320 760 300",
    "M1480 430 C1510 300 1550 220 1640 150",
    "M1230 285 C1250 200 1300 150 1380 110",
  ];
  const blooms = [[690, 180], [820, 140], [960, 165], [1090, 235], [780, 300], [1190, 300], [1310, 210], [1450, 250], [1580, 160], [1020, 110], [1390, 105], [900, 300]];
  let html = sky("sk-sky", "#a77be6", "#dcc0ff") + glow("sk-glow", "#ffe6ff");
  html += `<circle class="bs-pulse" cx="420" cy="250" r="230" fill="url(#sk-glow)" ${anim(5, 0)}/>`;
  html += `<g class="bs-drift" ${anim(38, 5)}>${cloud(120, 210, 1.2, "#e9d6ff", L)}${cloud(520, 330, 0.9, "#e9d6ff", L)}</g>`;
  html += `<g class="bs-drift" ${anim(30, 12)}>${cloud(-60, 380, 0.8, "#d6b8ff", L)}${cloud(860, 420, 1, "#d6b8ff", L)}</g>`;
  html += `<path d="M180 660 L500 310 Q560 285 620 300 L1010 660 Z" fill="#c4a0f4" stroke="${L}" stroke-width="6" stroke-linejoin="round"/>`;
  html += `<path d="M430 390 L500 310 Q560 285 620 300 L700 380 Q640 360 600 395 Q560 360 520 400 Q480 370 430 390 Z" fill="#f4e9ff" stroke="${L}" stroke-width="5" stroke-linejoin="round"/>`;
  html += `<g class="bs-tree">`;
  for (const d of branches) html += `<path d="${d}" fill="none" stroke="${L}" stroke-width="44" stroke-linecap="round"/>`;
  for (const d of branches) html += `<path d="${d}" fill="none" stroke="#8a5bcf" stroke-width="32" stroke-linecap="round"/>`;
  for (const [x, y] of blooms) {
    const cs = Array.from({ length: 6 }, (_, k) => [x + Math.cos(k * 1.1) * 48 * (0.6 + r() * 0.5), y + Math.sin(k * 1.1) * 32 * (0.6 + r() * 0.5), 34 + r() * 22]);
    html += `<g class="bs-sway" ${anim(3 + r() * 2.5, r() * 4)}>${blob(cs, "#f59ae0", "#a2398f", 9)}`;
    html += cs.slice(0, 3).map(([cx, cy, cr]) => `<circle cx="${f1(cx - cr * 0.3)}" cy="${f1(cy - cr * 0.35)}" r="${f1(cr * 0.32)}" fill="#ffd3f4"/>`).join("") + `</g>`;
  }
  html += `</g>`;
  html += blob([[-20, 690, 120], [200, 670, 110], [420, 700, 100], [650, 675, 120], [900, 700, 110], [1150, 680, 125], [1400, 700, 110], [1620, 680, 120]], "#9f6be0", L, 10);
  html += hatchedGround("sk-dots", "#9466dc", "#7d4cc9", 690);
  html += fallers(r, 26, (rr) => `<ellipse rx="${f1(7 + rr() * 6)}" ry="${f1(4 + rr() * 3)}" fill="#ffc6ef" stroke="#b5479f" stroke-width="2"/>`, 7, 13);
  return html;
}

function jungle() {
  const r = rng(23);
  const L = "#3d5a12";
  let html = sky("jg-sky", "#fff1a0", "#e0ee86") + glow("jg-glow", "#fffbe0");
  html += `<circle class="bs-pulse" cx="800" cy="230" r="260" fill="url(#jg-glow)" ${anim(4, 0)}/>`;
  html += `<g class="bs-drift" ${anim(34, 8)}>${cloud(150, 170, 1, "#fbf6c8", L)}${cloud(1120, 140, 1.1, "#fbf6c8", L)}</g>`;
  for (let i = 0; i < 6; i++) {
    html += `<g transform="translate(${790 + (r() - 0.5) * 30} 250)"><circle class="bs-smoke" r="${f1(26 + r() * 16)}" fill="#f5f7d8" stroke="${L}" stroke-width="5" ${anim(5, i * 0.85)}/></g>`;
  }
  html += `<path d="M480 640 L740 265 Q800 245 860 265 L1120 640 Z" fill="#b5d867" stroke="${L}" stroke-width="6" stroke-linejoin="round"/>`;
  html += `<path d="M740 265 Q800 290 860 265" fill="none" stroke="${L}" stroke-width="6"/>`;
  const stalks = [40, 130, 215, 300, 390, 1180, 1265, 1350, 1440, 1530];
  for (const x of stalks) {
    const w = 34 + r() * 14;
    const top = -60 - r() * 60;
    let s = `<rect x="${f1(x - w / 2)}" y="${f1(top)}" width="${f1(w)}" height="${f1(720 - top)}" rx="${f1(w / 2)}" fill="#a9d24c" stroke="${L}" stroke-width="6"/>`;
    for (let y = 40 + r() * 60; y < 680; y += 105 + r() * 30) {
      s += `<path d="M${f1(x - w / 2)} ${f1(y)} h${f1(w)}" stroke="${L}" stroke-width="5"/>`;
      if (r() < 0.55) {
        const dir = r() < 0.5 ? -1 : 1;
        s += `<path class="bs-leaf" d="M${f1(x)} ${f1(y)} q${dir * 60} -40 ${dir * 130} -10 q${-dir * 60} 30 ${-dir * 130} 10 z" fill="#7cb52c" stroke="${L}" stroke-width="5" stroke-linejoin="round" ${anim(1.6 + r(), r() * 2)}/>`;
      }
    }
    html += `<g class="bs-bamboo" ${anim(3.2 + r() * 2.4, r() * 4)}>${s}</g>`;
  }
  const bushes = [[60, 650], [300, 670], [560, 660], [1040, 665], [1290, 650], [1540, 670]];
  for (const [x, y] of bushes) {
    html += blob([[x - 80, y, 80], [x, y - 40, 100], [x + 90, y, 85], [x + 20, y + 30, 90]], "#8cbe3a", L, 10, `class="bs-breathe" ${anim(2.6 + r() * 1.6, r() * 3)}`);
  }
  html += hatchedGround("jg-dots", "#93c142", "#addb5c", 700);
  html += fallers(r, 12, () => `<path d="M0 0 q14 -10 30 0 q-14 10 -30 0z" fill="#8cc63a" stroke="${L}" stroke-width="3"/>`, 9, 15);
  return html;
}

function swamp() {
  const r = rng(37);
  const L = "#24431c";
  let html = sky("sw-sky", "#335f2b", "#6f9f3c") + glow("sw-glow", "#fff27a") + glow("sw-fly", "#fffbb0");
  html += `<ellipse class="bs-pulse" cx="800" cy="60" rx="520" ry="260" fill="url(#sw-glow)" ${anim(4.5, 0)}/>`;
  for (const [x, w] of [[60, 70], [250, 50], [470, 60], [1080, 56], [1290, 72], [1500, 60]]) {
    html += `<rect x="${x}" y="-20" width="${w}" height="420" fill="#4b3b22" stroke="${L}" stroke-width="6"/>`;
  }
  for (let i = 0; i < 3; i++) {
    html += `<path class="bs-shaft" d="M${620 + i * 140} -20 L${520 + i * 190} 460 L${600 + i * 190} 460 L${680 + i * 140} -20 Z" fill="#fff6a0" ${anim(3.5 + i, i * 1.3)}/>`;
  }
  html += `<rect x="-20" y="360" width="1640" height="320" fill="#4f9a45" stroke="${L}" stroke-width="6"/>`;
  for (let i = 0; i < 9; i++) {
    html += `<rect class="bs-lap" x="${f1(r() * 1500)}" y="${f1(390 + r() * 230)}" width="${f1(80 + r() * 160)}" height="9" rx="4.5" fill="#8fd16a" ${anim(3 + r() * 2, r() * 4)}/>`;
  }
  for (let i = 0; i < 7; i++) {
    html += `<g transform="translate(${f1(150 + r() * 1300)} ${f1(420 + r() * 200)})"><ellipse class="bs-ripple" rx="90" ry="22" fill="none" stroke="#d3f59a" stroke-width="5" ${anim(3.4 + r() * 1.5, r() * 4)}/></g>`;
  }
  for (const [x, y, w] of [[620, 470, 170], [900, 430, 140], [1180, 500, 190]]) {
    html += `<path d="M${x - w / 2} ${y} v34 a${w / 2} 26 0 0 0 ${w} 0 v-34" fill="#7f8b62" stroke="${L}" stroke-width="6"/><ellipse cx="${x}" cy="${y}" rx="${w / 2}" ry="26" fill="#a8b386" stroke="${L}" stroke-width="6"/>`;
  }
  for (let i = 0; i < 8; i++) {
    const x = 80 + r() * 1440;
    const y = 400 + r() * 240;
    const s = 0.7 + r() * 0.6;
    html += `<g transform="translate(${f1(x)} ${f1(y)}) scale(${f1(s)})"><path class="bs-pad" d="M0 0 L62 -14 A64 30 0 1 1 58 12 Z" fill="#3f8a35" stroke="${L}" stroke-width="6" stroke-linejoin="round" ${anim(2.4 + r() * 1.4, r() * 3)}/></g>`;
  }
  // Kappa peeking out of the water, clipped at the waterline.
  html += `<defs><clipPath id="sw-clip"><rect x="200" y="300" width="300" height="200"/></clipPath></defs>
  <g clip-path="url(#sw-clip)"><g class="bs-peek" ${anim(6, 0)}>
    <circle cx="330" cy="470" r="52" fill="#93d14f" stroke="${L}" stroke-width="7"/>
    <path d="M290 440 q40 -30 80 0" fill="#d7f08a" stroke="${L}" stroke-width="6"/>
    <g class="bs-blink" ${anim(4, 1)}><circle cx="310" cy="465" r="8" fill="${L}"/><circle cx="350" cy="465" r="8" fill="${L}"/></g>
    <path d="M318 485 q12 14 26 0 z" fill="#ffb02e" stroke="${L}" stroke-width="5" stroke-linejoin="round"/>
  </g></g><path d="M250 498 q80 -14 160 0" fill="none" stroke="#d3f59a" stroke-width="6" stroke-linecap="round"/>`;
  for (let i = 0; i < 16; i++) {
    html += `<g transform="translate(${f1(r() * 1600)} ${f1(80 + r() * 560)})"><g class="bs-firefly" ${anim(4 + r() * 4, r() * 6)}><circle r="22" fill="url(#sw-fly)"/><circle r="5" fill="#fffbd0"/></g></g>`;
  }
  html += blob([[-20, 700, 90], [260, 690, 80], [560, 710, 90], [880, 690, 80], [1180, 705, 95], [1480, 690, 85], [1660, 700, 80]], "#5e9c36", L, 10);
  html += hatchedGround("sw-dots", "#5f9b37", "#7fbc49", 710);
  return html;
}

function snow() {
  const r = rng(53);
  const L = "#2f6f6a";
  let html = sky("sn-sky", "#c8f4ea", "#eafff9");
  html += `<g class="bs-drift" ${anim(40, 6)}>${cloud(200, 140, 1.2, "#ffffff", L)}${cloud(1100, 110, 1, "#ffffff", L)}</g>`;
  html += blob([[100, 420, 220], [460, 450, 200], [820, 430, 230], [1180, 445, 210], [1520, 420, 230]], "#e2fbf5", L, 8);
  const pines = [[90, 420, 1.1], [260, 450, 0.8], [1330, 440, 0.9], [1500, 410, 1.2], [1120, 470, 0.7]];
  for (const [x, y, s] of pines) {
    const tri = (dy, w) => `<path d="M${x} ${y + dy * s} l${-w * s} ${90 * s} h${2 * w * s} z" fill="#6cbcae" stroke="${L}" stroke-width="6" stroke-linejoin="round"/><path d="M${x} ${y + dy * s} l${-w * 0.45 * s} ${40 * s} q${w * 0.45 * s} 12 ${w * 0.9 * s} 0 z" fill="#ffffff"/>`;
    html += `<g class="bs-bamboo" ${anim(3.5 + r() * 2, r() * 3)}><rect x="${x - 10 * s}" y="${y + 150 * s}" width="${20 * s}" height="${70 * s}" fill="#5b4a3a" stroke="${L}" stroke-width="5"/>${tri(0, 70)}${tri(60, 95)}${tri(120, 120)}</g>`;
  }
  html += `<ellipse cx="800" cy="580" rx="470" ry="110" fill="#79d3cb" stroke="${L}" stroke-width="7"/>`;
  html += `<ellipse class="bs-shimmer" cx="760" cy="560" rx="300" ry="30" fill="#b8f1ea" ${anim(3, 0)}/>`;
  // Onsen bather bobbing, clipped at the water surface.
  html += `<defs><clipPath id="sn-clip"><rect x="600" y="300" width="400" height="282"/></clipPath></defs>
  <g clip-path="url(#sn-clip)"><g class="bs-bob" ${anim(2.6, 0)}>
    <circle cx="800" cy="540" r="66" fill="#d9a27a" stroke="${L}" stroke-width="7"/>
    <path d="M745 500 q55 -70 110 0 q-55 16 -110 0 z" fill="#ffffff" stroke="${L}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M760 492 q40 -26 80 0" fill="none" stroke="#4fc1b6" stroke-width="6"/>
    <path d="M770 545 q10 8 20 0 M810 545 q10 8 20 0" fill="none" stroke="${L}" stroke-width="5" stroke-linecap="round"/>
    <circle cx="764" cy="562" r="9" fill="#f2909a" opacity="0.7"/><circle cx="836" cy="562" r="9" fill="#f2909a" opacity="0.7"/>
  </g></g>`;
  for (let i = 0; i < 9; i++) {
    html += `<g transform="translate(${f1(420 + r() * 760)} 540)"><ellipse class="bs-steam" rx="${f1(40 + r() * 40)}" ry="${f1(24 + r() * 16)}" fill="#ffffff" ${anim(5 + r() * 3, r() * 7)}/></g>`;
  }
  html += blob([[-40, 690, 120], [200, 660, 110], [430, 690, 100], [1170, 690, 110], [1400, 660, 120], [1640, 690, 110]], "#f8fffd", L, 10);
  html += hatchedGround("sn-dots", "#e4f7f2", "#b5ded6", 720);
  html += fallers(r, 48, (rr) => `<circle r="${f1(3 + rr() * 5)}" fill="#ffffff" stroke="#9fd6cc" stroke-width="1.5"/>`, 7, 14);
  return html;
}

function spirit() {
  const r = rng(71);
  const L = "#4a1f7a";
  let html = sky("sp-sky", "#7d4fd6", "#b783f2") + glow("sp-moon", "#ffb8f6") + glow("sp-wisp", "#ff8df0");
  html += `<circle class="bs-pulse" cx="1000" cy="260" r="330" fill="url(#sp-moon)" ${anim(3.6, 0)}/>`;
  html += `<circle cx="1000" cy="260" r="150" fill="#f8d2ff" stroke="${L}" stroke-width="7"/>`;
  html += `<circle cx="950" cy="220" r="26" fill="#ebb7f6"/><circle cx="1060" cy="300" r="34" fill="#ebb7f6"/><circle cx="1040" cy="200" r="14" fill="#ebb7f6"/>`;
  for (let i = 0; i < 4; i++) {
    const x = 200 + i * 360;
    html += `<g class="bs-drift" ${anim(26 + i * 6, i * 5)}><path d="M${x} ${300 + (i % 2) * 90} q50 -60 100 0 t100 0 q20 40 -30 50 q-40 5 -40 -30" fill="none" stroke="#e2b4ff" stroke-width="12" stroke-linecap="round"/></g>`;
  }
  // Cave frame with stalactites; drops fall from the tips.
  let top = "M-20 -20 H1620 V60";
  const tips = [];
  for (let x = 1600; x > 0; x -= 80 + r() * 60) {
    const tip = 90 + r() * 170;
    tips.push([x - 35, tip]);
    top += ` L${f1(x - 35)} ${f1(tip)} L${f1(x - 70)} ${f1(50 + r() * 30)}`;
  }
  html += `<path d="${top} L-20 60 Z" fill="#5d32a6" stroke="${L}" stroke-width="7" stroke-linejoin="round"/>`;
  html += `<path d="M-20 -20 L240 -20 Q300 200 210 420 Q140 600 -20 640 Z" fill="#6a3bb8" stroke="${L}" stroke-width="7"/>`;
  html += `<path d="M1620 -20 L1370 -20 Q1300 220 1400 430 Q1470 600 1620 650 Z" fill="#6a3bb8" stroke="${L}" stroke-width="7"/>`;
  for (const [x, y] of tips.filter((_, i) => i % 3 === 0)) {
    html += `<g transform="translate(${f1(x)} ${f1(y)})"><path class="bs-drip" d="M0 0 q-7 12 0 18 q7 -6 0 -18 z" fill="#ffc8fb" ${anim(2.8 + r() * 2, r() * 4)}/></g>`;
  }
  html += `<ellipse cx="800" cy="640" rx="380" ry="60" fill="#ff9cf0" stroke="${L}" stroke-width="7"/>`;
  html += `<ellipse class="bs-shimmer" cx="780" cy="630" rx="240" ry="18" fill="#ffd6fb" ${anim(2.4, 0)}/>`;
  const wisps = [[430, 420, 1.35], [650, 590, 0.85], [1210, 380, 1], [1360, 560, 0.75], [930, 520, 0.6]];
  for (const [x, y, s] of wisps) {
    html += `<g transform="translate(${x} ${y}) scale(${s})"><g class="bs-float" ${anim(2.6 + r() * 1.6, r() * 3)}>
      <circle r="120" fill="url(#sp-wisp)"/>
      <g class="bs-flicker" ${anim(0.45 + r() * 0.25, r())}>
        <path d="M0 60 C-48 60 -58 8 -32 -32 C-20 -52 -6 -74 0 -118 C12 -74 32 -56 40 -26 C58 14 46 60 0 60 Z" fill="#ffb5f6" stroke="#d94fcf" stroke-width="6" stroke-linejoin="round"/>
        <path d="M0 52 C-26 52 -30 20 -16 0 C-8 -12 -2 -26 0 -46 C8 -24 20 -12 24 6 C30 30 22 52 0 52 Z" fill="#ffe3fc"/>
      </g>
      <g class="bs-blink" ${anim(3.5 + r() * 2, r() * 3)}><circle cx="-12" cy="22" r="5" fill="${L}"/><circle cx="12" cy="22" r="5" fill="${L}"/></g>
      <path d="M-7 33 q7 7 14 0" fill="none" stroke="${L}" stroke-width="4" stroke-linecap="round"/>
    </g></g>`;
  }
  for (let i = 0; i < 18; i++) {
    html += `<g transform="translate(${f1(r() * 1600)} ${f1(80 + r() * 560)})"><path class="bs-twinkle" d="M0 -14 L4 -4 L14 0 L4 4 L0 14 L-4 4 L-14 0 L-4 -4 Z" fill="#fff0ff" ${anim(1.6 + r() * 2, r() * 3)}/></g>`;
  }
  html += blob([[-20, 720, 100], [260, 700, 90], [1340, 700, 95], [1620, 720, 100]], "#9a62e6", L, 10);
  html += hatchedGround("sp-dots", "#9a62e6", "#b383f2", 720);
  return html;
}

// Lobby dragon: the original illustration, kept intact. It floats, tilts and breathes as one
// piece over a turning teal sunburst; only the mane and tail tips ripple slightly.
const DR_HEAD_U = 0.37; // head position across the image (0..1)

function dragon() {
  let rays = "";
  for (let i = 0; i < 28; i++) {
    const a0 = (i / 28) * Math.PI * 2;
    const a1 = ((i + 0.5) / 28) * Math.PI * 2;
    rays += `<path d="M800 450 L${f1(800 + Math.cos(a0) * 1500)} ${f1(450 + Math.sin(a0) * 1500)} L${f1(800 + Math.cos(a1) * 1500)} ${f1(450 + Math.sin(a1) * 1500)} Z"/>`;
  }
  return `<rect width="1600" height="900" fill="#0d5866"/>${glow("dr-glow", "#8ff8ff")}
  <g class="bs-spin" fill="#178a91" ${anim(36, 0)}>${rays}</g>
  <circle class="bs-pulse" cx="800" cy="450" r="520" fill="url(#dr-glow)" ${anim(2.4, 0)}/>`;
}

function mountDragonWarp(canvas, url) {
  const img = new Image();
  const ctx = canvas.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const frame = (now) => {
    if (!canvas.isConnected) return; // scene replaced: stop the loop
    const box = canvas.getBoundingClientRect();
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const W = Math.max(1, Math.round(box.width * dpr));
    const H = Math.max(1, Math.round(box.height * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const t = now / 1000;
    // Rigid motion carries the life: float, tilt and breathe as one piece.
    // Cover plus overscan so the drawing's cut edges never come on screen while it tilts and floats.
    const s = Math.max(W / img.width, H / img.height) * (1.1 + 0.02 * Math.sin(t * 1.1));
    const dw = img.width * s;
    const dh = img.height * s;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.translate(W / 2 + Math.sin(t * 0.5) * dw * 0.012, H / 2 + Math.sin(t * 0.8) * dh * 0.022);
    ctx.rotate(Math.sin(t * 0.6) * 0.028);
    // Only the mane and tail at the far edges ripple, gently; head and body stay solid.
    const sw = Math.max(2, Math.round(dw / 260));
    for (let x = 0; x < dw; x += sw) {
      const u = x / dw;
      const edge = Math.max(0, Math.abs(u - DR_HEAD_U) - 0.25) / 0.38;
      const off = dh * 0.012 * Math.min(1, edge) * Math.sin(u * Math.PI * 2.2 - t * 1.6);
      ctx.drawImage(img, u * img.width, 0, sw / s, img.height, x - dw / 2, off - dh / 2, sw + 0.75, dh);
    }
    if (!still) requestAnimationFrame(frame);
  };
  img.onload = () => requestAnimationFrame(frame);
  img.src = url;
}

const SCENES = { sakura, jungle, swamp, snow, spirit, lobby: dragon, "island-sky": dragon };

/** Show `url` on `el`: an animated SVG scene for biomes, otherwise the image itself. */
export function applyBg(el, url) {
  const key = bgKey(url);
  el.dataset.bg = key;
  for (const old of el.querySelectorAll(":scope > .bg-scene")) old.remove();
  const scene = SCENES[key];
  if (!scene) {
    el.style.backgroundImage = url ? `url("${url}")` : "none";
    return key;
  }
  el.style.backgroundImage = "none";
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "bg-scene");
  svg.setAttribute("viewBox", "0 0 1600 900");
  svg.setAttribute("preserveAspectRatio", "xMidYMid slice");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = scene(url);
  el.prepend(svg);
  if (scene === dragon) {
    const canvas = document.createElement("canvas");
    canvas.className = "bg-scene";
    canvas.setAttribute("aria-hidden", "true");
    svg.after(canvas);
    mountDragonWarp(canvas, url);
  }
  return key;
}
