import { loadShirtAssets, renderAvatarMedallion, renderShirt } from "./shared/shirt-renderer.mjs";
import { drawStrokesToCanvas } from "./shared/stroke-codec.mjs";
import { mountDojoFx } from "./shared/dojo-fx.mjs";
import { applyBg } from "./shared/bg-scenes.mjs";
import { TutorialSfx } from "./sfx.js";

const stageEl = document.getElementById("stage");
const sceneBg = document.getElementById("scene-bg");
const sceneRoot = document.getElementById("scene-root");
const cloudBug = document.getElementById("cloud-bug");
const wipeFx = document.getElementById("wipe-fx");
const flashFx = document.getElementById("flash-fx");
const startOverlay = document.getElementById("start-overlay");
const presenterBar = document.getElementById("presenter-bar");
const beatDotsEl = document.getElementById("beat-dots");
const beatLabelEl = document.getElementById("beat-label");
const beatProgressFill = document.getElementById("beat-progress-fill");

const btnStartAuto = document.getElementById("btn-start-auto");
const btnStartManual = document.getElementById("btn-start-manual");
const btnPrev = document.getElementById("btn-prev");
const btnPlay = document.getElementById("btn-play");
const btnNext = document.getElementById("btn-next");
const btnReplay = document.getElementById("btn-replay");
const btnMode = document.getElementById("btn-mode");
const btnMute = document.getElementById("btn-mute");
const btnHide = document.getElementById("btn-hide");
const btnFs = document.getElementById("btn-fs");

const sfx = new TutorialSfx("./assets/audio/audio-manifest.json");
const dojoFx = mountDojoFx(document.getElementById("dojo-fx-canvas"));
let assets = null;

// Full-bleed viewport: background covers 100vw x 100dvh, inner 1920x1080 scene scales cleanly
function fitStage() {
  const vw = window.visualViewport?.width || window.innerWidth;
  const vh = window.visualViewport?.height || window.innerHeight;
  const scale = Math.min(vw / 1920, vh / 1080);
  stageEl.style.setProperty("--stage-scale", "scale(1)");
  stageEl.style.transform = "none";
  sceneRoot.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(4)})`;
  if (startOverlay) startOverlay.style.setProperty("--ui-scale", `${Math.min(1, scale * 1.15).toFixed(4)}`);
}
window.addEventListener("resize", fitStage);
window.addEventListener("orientationchange", fitStage);
window.visualViewport?.addEventListener("resize", fitStage);
fitStage();

// Crisp hand-inked SVG helper graphics
const CORNER_CLOUDS_SVG = `
  <svg class="corner-clouds" viewBox="0 0 1920 1080" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <!-- Top-left golden scalloped martial clouds -->
    <g stroke="#0B1220" stroke-width="8" stroke-linejoin="round">
      <path d="M-20 -20 H440 C430 48 370 72 318 52 C292 115 210 128 164 82 C130 148 48 162 -20 130 Z" fill="#FFD23F"/>
      <path d="M-20 -20 H340 C325 32 275 48 232 34 C205 82 140 94 102 60 C72 108 16 116 -20 96 Z" fill="#F99B1C"/>
      <!-- Top-right royal purple clouds -->
      <path d="M1940 -20 H1480 C1490 48 1550 72 1602 52 C1628 115 1710 128 1756 82 C1790 148 1872 162 1940 130 Z" fill="#8A4FD4"/>
      <path d="M1940 -20 H1580 C1595 32 1645 48 1688 34 C1715 82 1780 94 1818 60 C1848 108 1904 116 1940 96 Z" fill="#5D2B9E"/>
      <!-- Bottom-left purple clouds -->
      <path d="M-20 1100 H460 C445 1030 385 1005 332 1025 C300 962 215 950 168 998 C132 932 45 922 -20 956 Z" fill="#8A4FD4"/>
      <path d="M-20 1100 H355 C340 1046 286 1032 240 1048 C210 996 140 986 104 1022 C72 974 16 968 -20 990 Z" fill="#5D2B9E"/>
      <!-- Bottom-right golden clouds -->
      <path d="M1940 1100 H1460 C1475 1030 1535 1005 1588 1025 C1620 962 1705 950 1752 998 C1788 932 1875 922 1940 956 Z" fill="#FFD23F"/>
      <path d="M1940 1100 H1565 C1580 1046 1634 1032 1680 1048 C1710 996 1780 986 1816 1022 C1848 974 1904 968 1940 990 Z" fill="#F99B1C"/>
    </g>
  </svg>
`;

const DEMO_QR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 37 37" shape-rendering="crispEdges"><path fill="#FFFFFF" d="M0 0h37v37H0z"/><path stroke="#0B1220" d="M2 2.5h7m2 0h1m1 0h2m1 0h1m3 0h4m1 0h1m2 0h7M2 3.5h1m5 0h1m3 0h3m2 0h1m2 0h1m1 0h2m4 0h1m5 0h1M2 4.5h1m1 0h3m1 0h1m1 0h1m2 0h1m2 0h2m3 0h1m1 0h2m1 0h1m1 0h1m1 0h3m1 0h1M2 5.5h1m1 0h3m1 0h1m1 0h3m7 0h1m2 0h1m1 0h2m1 0h1m1 0h3m1 0h1M2 6.5h1m1 0h3m1 0h1m1 0h1m4 0h5m2 0h1m1 0h1m3 0h1m1 0h3m1 0h1M2 7.5h1m5 0h1m1 0h1m1 0h1m1 0h3m2 0h1m1 0h1m2 0h3m1 0h1m5 0h1M2 8.5h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7M10 9.5h1m1 0h1m1 0h1m1 0h1m1 0h1m2 0h5M2 10.5h1m1 0h5m2 0h2m1 0h3m2 0h1m1 0h1m2 0h2m2 0h5M4 11.5h2m1 0h1m2 0h4m1 0h2m1 0h5m1 0h2m2 0h2m1 0h3M4 12.5h1m3 0h3m1 0h8m4 0h1m1 0h2m2 0h1m1 0h2M2 13.5h1m1 0h1m2 0h1m1 0h1m3 0h1m1 0h1m3 0h4m2 0h1m1 0h2m1 0h3M2 14.5h2m4 0h2m1 0h2m1 0h1m1 0h3m2 0h7m3 0h1m1 0h1M2 15.5h2m2 0h2m2 0h4m1 0h1m1 0h1m1 0h2m2 0h1m2 0h1m1 0h1m3 0h3M2 16.5h1m1 0h1m3 0h1m7 0h3m3 0h3m2 0h2m2 0h3M3 17.5h3m1 0h1m1 0h1m4 0h4m5 0h2m1 0h7M2 18.5h1m1 0h1m1 0h4m4 0h4m1 0h2m3 0h1m1 0h2m1 0h3m2 0h1M2 19.5h1m1 0h4m4 0h1m2 0h2m1 0h1m1 0h2m1 0h7m1 0h2m1 0h1M4 20.5h2m1 0h3m3 0h1m1 0h1m1 0h1m2 0h1m1 0h2m3 0h1m1 0h2m1 0h2M2 21.5h3m2 0h1m1 0h1m3 0h1m1 0h1m1 0h2m3 0h4m1 0h7M2 22.5h2m1 0h1m1 0h2m1 0h1m2 0h1m3 0h1m2 0h1m2 0h1m3 0h1m2 0h2m1 0h2M2 23.5h3m2 0h1m1 0h3m2 0h6m2 0h3m2 0h1m1 0h1m1 0h2m1 0h1M2 24.5h1m5 0h2m2 0h1m3 0h1m2 0h1m1 0h1m1 0h2m2 0h1m2 0h2m1 0h1M2 25.5h1m2 0h1m3 0h2m2 0h3m2 0h1m2 0h3m1 0h4m3 0h3M2 26.5h1m2 0h2m1 0h1m1 0h4m4 0h2m1 0h1m2 0h1m1 0h6m2 0h1M10 27.5h4m4 0h2m1 0h2m1 0h3m3 0h1m1 0h3M2 28.5h7m2 0h1m1 0h2m1 0h4m4 0h3m1 0h1m1 0h1m1 0h1M2 29.5h1m5 0h1m1 0h1m1 0h1m1 0h1m1 0h2m1 0h3m3 0h2m3 0h3m1 0h1M2 30.5h1m1 0h3m1 0h1m1 0h2m1 0h2m2 0h2m3 0h3m1 0h6m1 0h1M2 31.5h1m1 0h3m1 0h1m1 0h1m1 0h1m1 0h1m1 0h2m2 0h1m2 0h1m1 0h1m1 0h1m2 0h3m1 0h1M2 32.5h1m1 0h3m1 0h1m1 0h4m2 0h4m2 0h8m2 0h1M2 33.5h1m5 0h1m3 0h1m2 0h1m1 0h1m5 0h2m3 0h1m1 0h3M2 34.5h7m1 0h3m2 0h3m1 0h1m4 0h3m2 0h1m1 0h1m1 0h1"/></svg>`;

// Sample selfie shown wherever the tutorial demonstrates "you" / a selfie avatar.
const DEMO_SELFIE_DATA_URL = "./assets/selfie/demo-selfie.jpg";

function arrowSvg(color = "#FFD23F", rotateDeg = 0, width = 128) {
  return `
    <svg width="${width}" viewBox="0 0 140 84" fill="none" xmlns="http://www.w3.org/2000/svg"
         style="transform:rotate(${rotateDeg}deg);display:block;">
      <path d="M12 52 Q54 22 96 38 L86 14 L130 44 L86 72 L94 50 Q56 42 18 66 Z"
            fill="${color}" stroke="#0B1220" stroke-width="7" stroke-linejoin="round"/>
    </svg>
  `;
}

const LIGHTNING_SVG = `
  <svg width="136" height="620" viewBox="0 0 110 520" fill="none" xmlns="http://www.w3.org/2000/svg"
       style="filter:drop-shadow(0 0 16px rgba(143,248,255,0.9));">
    <path d="M62 0 L38 126 L74 142 L28 264 L78 282 L24 402 L64 418 L44 520"
          stroke="#8FF8FF" stroke-width="14" stroke-linecap="round" stroke-linejoin="round" opacity="0.6"/>
    <path d="M62 0 L38 126 L74 142 L28 264 L78 282 L24 402 L64 418 L44 520"
          stroke="#FFFFFF" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
`;

const DEMO_PLAYERS = [
  { name: "KAI", avatarId: "kappa", accentColor: "#00D5FF" },
  { name: "MIRA", avatarId: "cat", accentColor: "#5E9EF0" },
  { name: "TAKO", avatarId: "catfish", accentColor: "#8C66FF" },
  { name: "ZARA", avatarId: "redDemon", accentColor: "#6DCA59" },
  { name: "RYU", avatarId: "fire", accentColor: "#E09C4A" },
  { name: "ECHO", avatarId: "crow", accentColor: "#F26E6F" },
  { name: "NOVA", avatarId: "blueDemon", accentColor: "#E37CE5" },
  { name: "SAGE", avatarId: "fox", accentColor: "#95B798" },
  { name: "MILO", avatarId: "bun", accentColor: "#9D6F72" },
  { name: "LUNA", avatarId: "raccoon", accentColor: "#74BDDC" },
  { name: "JADE", avatarId: "monkey", accentColor: "#F4A261" },
  { name: "REX", avatarId: "umbrella", accentColor: "#FF85B3" },
  { name: "CLEO", avatarId: "baku", accentColor: "#72C8FF" },
  { name: "MAYA", avatarId: "snake", accentColor: "#7CE8A6" },
  { name: "FINN", avatarId: "hair", accentColor: "#E0DB99" },
  { name: "OTTO", avatarId: "dog", accentColor: "#B8A9FF" },
];

const REMIX_STROKES = [
  [3, 12, 85, 58, 160, 26, 235, 58, 160, 82, 85, 58], // golden halo/crown
  [4, 11, 56, 245, 160, 278, 264, 242], // green karate belt smile
  [5, 10, 62, 112, 108, 146], // blue lightning accent
  [5, 10, 258, 112, 212, 146],
];

const SCRATCH_STROKES = [
  [3, 14, 95, 78, 160, 44, 225, 78, 244, 164, 210, 238, 160, 252, 110, 238, 76, 164, 95, 78],
  [0, 11, 126, 134, 136, 134],
  [0, 11, 184, 134, 194, 134],
  [2, 12, 122, 188, 160, 216, 198, 188],
  [1, 9, 160, 22, 160, 56],
];

function makeSelfieMedallion(size = 86, borderColor = "#FFD23F") {
  const wrap = document.createElement("div");
  wrap.className = "dojo-medallion";
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;
  wrap.style.borderColor = borderColor;
  const img = document.createElement("img");
  img.src = DEMO_SELFIE_DATA_URL;
  img.alt = "Selfie Avatar";
  wrap.appendChild(img);
  return wrap;
}

// =========================================================================
// BEAT DEFINITIONS (11 Beats · Presenter-Friendly 4.5–6.5s Pacing)
// =========================================================================
let activeTimers = [];
let activeRafs = [];

function clearBeatWork() {
  for (const t of activeTimers) clearTimeout(t);
  activeTimers = [];
  for (const r of activeRafs) cancelAnimationFrame(r);
  activeRafs = [];
}

function after(ms, fn) {
  const id = setTimeout(() => {
    if (isPaused) {
      // If paused mid-beat, reschedule when resumed
      pendingPausedFns.push(fn);
      return;
    }
    fn();
  }, ms);
  activeTimers.push(id);
}

// iPhone-style selfie camera that overlays a .phone-frame: opens, snaps, then crops into the avatar.
function selfieCamHtml() {
  const icon = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  return `
    <div class="phone-cam" aria-hidden="true">
      <div class="cam-top">
        ${icon('<circle cx="12" cy="12" r="10"/><path d="M13 5l-5 8h4l-1 6 5-8h-4z"/>')}
        <span class="cam-chev">${icon('<path d="M7 14l5-5 5 5"/>')}</span>
        ${icon('<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="6.5" stroke-dasharray="1.6 1.6"/><circle cx="12" cy="12" r="10"/>')}
      </div>
      <div class="cam-finder">
        <img src="${DEMO_SELFIE_DATA_URL}" alt="" />
        <div class="cam-face"></div>
        <div class="cam-zoom">1×</div>
      </div>
      <div class="cam-caption">LOOKING GOOD, ALEX!</div>
      <div class="cam-modes"><span>SLO-MO</span><span>VIDEO</span><span class="on">PHOTO</span><span>PORTRAIT</span><span>PANO</span></div>
      <div class="cam-bar">
        <div class="cam-thumb"><img src="${DEMO_SELFIE_DATA_URL}" alt="" /></div>
        <div class="cam-shutter"></div>
        <div class="cam-flip">${icon('<path d="M4 9a8 8 0 0 1 14-3l2 2M20 15a8 8 0 0 1-14 3l-2-2"/><path d="M20 4v4h-4M4 20v-4h4"/>')}</div>
      </div>
      <div class="cam-blink"></div>
    </div>`;
}
// Schedules the camera sequence from t0 (ms into the beat); returns when the avatar is shown.
// Places a .pointer-arrow next to its data-aim target (scene coordinates), pointing at it from data-side
const ARROW_DIR = { right: [-1, 0], left: [1, 0], top: [0, 1], bottom: [0, -1] }; // direction the arrow points
function aimArrow(arrow) {
  const target = sceneRoot.querySelector(arrow.dataset.aim);
  const svg = arrow.querySelector("svg");
  if (!target || !svg) return;
  const root = sceneRoot.getBoundingClientRect();
  const k = root.width / 1920;
  const r = target.getBoundingClientRect();
  const side = arrow.dataset.side || "right";
  const [dx, dy] = ARROW_DIR[side];
  const w = svg.getBoundingClientRect().width / k || 120;
  const h = (w * 84) / 140;
  // edge midpoint of the target, then back off along the pointing direction so the tip lands just short of it
  const ex = (side === "left" ? r.left : side === "right" ? r.right : r.left + r.width / 2) - root.left;
  const ey = (side === "top" ? r.top : side === "bottom" ? r.bottom : r.top + r.height / 2) - root.top;
  const gap = 14 + w / 2;
  const cx = ex / k - dx * gap, cy = ey / k - dy * gap;
  svg.style.transform = `rotate(${Math.atan2(dy, dx) * (180 / Math.PI)}deg)`;
  arrow.style.left = `${cx - w / 2}px`;
  arrow.style.top = `${cy - h / 2}px`;
  arrow.style.setProperty("--bx", `${dx * 12}px`);
  arrow.style.setProperty("--by", `${dy * 12}px`);
}
new MutationObserver((muts) => {
  for (const m of muts) {
    const el = m.target;
    if (el.classList?.contains("pointer-arrow") && el.classList.contains("show") && el.dataset.aim) aimArrow(el);
  }
}).observe(sceneRoot, { subtree: true, attributes: true, attributeFilter: ["class"] });

function runSelfieCam(cam, t0) {
  after(t0, () => {
    // the camera covers the phone: drop pointers and spotlights aimed at what is underneath
    sceneRoot.querySelectorAll(".spotlight-ring.show, .pointer-arrow.show").forEach((el) => el.classList.remove("show"));
    cam?.classList.add("on");
    sfx.play("whoosh", { gain: 0.5 });
  });
  after(t0 + 1000, () => cam?.querySelector(".cam-shutter")?.classList.add("press"));
  after(t0 + 1130, () => {
    cam?.querySelector(".cam-shutter")?.classList.remove("press");
    cam?.classList.add("shot");
    sfx.play("votePop", { gain: 0.9 });
  });
  after(t0 + 1900, () => cam?.classList.add("avatar"));
  return t0 + 1900;
}

let pendingPausedFns = [];

function setBg(url, mode = "scrim") {
  sceneBg.className = `scene-bg ${mode}`;
  applyBg(sceneBg, url);
  if (!url) {
    dojoFx.setMood("none");
    return;
  }
  const u = String(url);
  if (mode === "arena-scrim" || u.includes("arena")) dojoFx.setMood("arena");
  else if (u.includes("snow")) dojoFx.setMood("snow");
  else if (u.includes("swamp") || u.includes("jungle") || u.includes("spirit")) dojoFx.setMood("jade");
  else dojoFx.setMood("sakura");
}

function triggerWipe() {
  wipeFx.classList.remove("active");
  void wipeFx.offsetWidth;
  wipeFx.classList.add("active");
}

// Leaving the title card: the TEE shirt is torn in two along a jagged seam, over the next beat.
const RIP_SEAM = [[52, 0], [47, 9], [55, 19], [45, 30], [54, 41], [46, 53], [55, 64], [47, 76], [53, 88], [49, 100]];
function ripTitleShirt() {
  const shirt = sceneRoot.querySelector(".hero-shirt-emblem");
  if (!shirt || matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  document.querySelector(".rip-layer")?.remove();
  // Position in the 1920x1080 scene, so the layer can reuse the scene's own scaling.
  const root = sceneRoot.getBoundingClientRect();
  const r = shirt.getBoundingClientRect();
  const k = root.width / 1920;
  const cx = (r.left + r.width / 2 - root.left) / k;
  const cy = (r.top + r.height / 2 - root.top) / k;
  const layer = document.createElement("div");
  layer.className = "scene-root rip-layer";
  layer.style.transform = sceneRoot.style.transform;
  const seam = RIP_SEAM.map(([x, y]) => `${x}% ${y}%`).join(", ");
  const back = [...RIP_SEAM].reverse().map(([x, y]) => `${x}% ${y}%`).join(", ");
  for (const side of ["left", "right"]) {
    const half = shirt.cloneNode(true);
    half.removeAttribute("id");
    half.classList.add("rip-half", side);
    half.style.left = `${cx - shirt.offsetWidth / 2}px`;
    half.style.top = `${cy - shirt.offsetHeight / 2}px`;
    half.style.clipPath = side === "left" ? `polygon(0 0, ${seam}, 0 100%)` : `polygon(100% 0, 100% 100%, ${back})`;
    layer.appendChild(half);
  }
  for (let i = 0; i < 9; i++) {
    const bit = document.createElement("div");
    bit.className = "rip-scrap";
    const a = (i / 9) * Math.PI * 2 + 0.4;
    bit.style.cssText = `left:${cx}px;top:${cy - 120 + i * 30}px;--dx:${Math.cos(a) * 520}px;--dy:${Math.sin(a) * 380 + 160}px;--r:${(i % 2 ? 1 : -1) * (240 + i * 50)}deg;--s:${0.6 + (i % 3) * 0.35};animation-delay:${0.32 + (i % 4) * 0.02}s`;
    layer.appendChild(bit);
  }
  const pow = document.createElement("div");
  pow.className = "rip-pow";
  pow.textContent = "RIIIP!";
  pow.style.left = `${cx}px`;
  pow.style.top = `${cy}px`;
  layer.appendChild(pow);
  sceneRoot.after(layer);
  shirt.style.visibility = "hidden";
  sfx.play("shirtSlice", { gain: 0.9 });
  setTimeout(() => layer.remove(), 1500);
  return true;
}

function triggerFlashAndShake() {
  flashFx.classList.remove("active");
  stageEl.classList.remove("shake");
  void flashFx.offsetWidth;
  flashFx.classList.add("active");
  stageEl.classList.add("shake");
}

const BEATS = [
  // -----------------------------------------------------------------------
  // BEAT 0: Authentic Fiery Sunburst Title Card
  // -----------------------------------------------------------------------
  {
    id: "title",
    title: "TITLE CARD",
    durationMs: 4800,
    showBug: false,
    render() {
      setBg(null, "");
      sfx.play("introExplosion", { gain: 0.78 });
      sceneRoot.innerHTML = `
        <div class="title-scene">
          <div class="fire-rays"></div>
          ${CORNER_CLOUDS_SVG}
          <div class="hero-lockup">
            <div class="hero-shirt-emblem">
              <div id="title-shirt-sil" style="width:100%;"></div>
              <div class="hero-shirt-tee">TEE</div>
            </div>
            <div class="hero-ko-slash">K.O.</div>
          </div>
          <div class="title-pill-row">
            <div id="tag-how" class="kinetic-tag">HOW TO PLAY</div>
            <div id="tag-150" class="kinetic-tag cyan">150-PLAYER EDITION</div>
          </div>
        </div>
      `;
      renderShirt(
        document.getElementById("title-shirt-sil"),
        { bg: "#0B1220", s: [] },
        { assetBase: "./assets", showSlogan: false, showShadow: false }
      );
      after(550, () => {
        document.getElementById("tag-how")?.classList.add("show");
        sfx.play("whoosh", { gain: 0.7 });
      });
      after(1050, () => {
        document.getElementById("tag-150")?.classList.add("show");
        sfx.play("sloganOn", { gain: 0.8 });
      });
    },
  },

  // -----------------------------------------------------------------------
  // BEAT 1: Chapter One Slam + Speedline Fighter Sweep
  // -----------------------------------------------------------------------
  {
    id: "chapter1",
    title: "CHAPTER 1 · JOIN",
    durationMs: 3600,
    showBug: true,
    render() {
      setBg(null, "");
      sfx.play("gong", { gain: 0.85 });
      sceneRoot.innerHTML = `
        <div class="chapter-scene">
          <div class="speed-band top" id="speed-top"></div>
          <div class="chapter-center">
            <div class="chapter-num">CHAPTER ONE</div>
            <div class="chapter-sub">JOIN THE DOJO</div>
          </div>
          <div class="speed-band bottom" id="speed-bot"></div>
        </div>
      `;
      // Endless marquee: two identical halves scrolled by exactly one half (-50%).
      // Each half holds the roster 3x (~4300px) so it always covers the ~3100px band.
      const fillBand = (band, players) => {
        const track = document.createElement("div");
        track.className = "band-track";
        const half = [...players, ...players, ...players];
        for (const p of [...half, ...half]) {
          track.appendChild(renderAvatarMedallion(p, { assetBase: "./assets", size: 112 }));
        }
        band.appendChild(track);
      };
      fillBand(document.getElementById("speed-top"), DEMO_PLAYERS.slice(0, 10));
      fillBand(document.getElementById("speed-bot"), [...DEMO_PLAYERS.slice(5, 10), ...DEMO_PLAYERS.slice(0, 5)]);
    },
  },

  // -----------------------------------------------------------------------
  // BEAT 2: Lobby — Scan QR, Room Code & Phone Join
  // -----------------------------------------------------------------------
  {
    id: "lobby-join",
    title: "LOBBY · QR & ROOM CODE",
    durationMs: 8200,
    showBug: false,
    render() {
      setBg("./assets/backgrounds/lobby.webp", "scrim");
      sfx.play("frameWipeOn", { gain: 0.75 });
      sceneRoot.innerHTML = `
        <div class="beat-header">
          <div class="beat-kicker gold">STEP 1 · JOIN ON YOUR PHONE</div>
          <h2 class="display-lg">SCAN THE QR OR ENTER THE CODE</h2>
        </div>

        <div class="split-stage">
          <!-- Left: Authentic Big Screen Lobby Card -->
          <div class="mini-tv-card">
            <div style="display:flex;flex-direction:column;gap:22px;">
              <div style="display:flex;align-items:center;gap:22px;">
                <div class="qr-demo-box" id="demo-qr-el" style="position:relative;">
                  ${DEMO_QR_SVG}
                  <div id="spot-qr" class="spotlight-ring" style="inset:-6px;border-radius:20px;"></div>
                </div>
                <div>
                  <div style="font-size:16px;font-weight:900;letter-spacing:0.08em;color:var(--ink-muted);">SCAN OR VISIT</div>
                  <div style="font-size:21px;font-weight:800;color:#fff;margin-top:4px;">teeko.local/play</div>
                  <div style="font-size:16px;font-weight:900;letter-spacing:0.08em;color:var(--ink-muted);margin-top:16px;">ROOM CODE</div>
                  <div id="demo-code-el" style="position:relative;display:inline-block;padding:4px 10px 2px;margin-left:-10px;font-family:var(--font-display);font-size:84px;line-height:0.92;color:var(--round1-cyan);-webkit-text-stroke:4px var(--dojo-night);paint-order:stroke fill;letter-spacing:0.08em;">
                    DOJO
                    <div id="spot-code" class="spotlight-ring cyan" style="inset:-4px;border-radius:16px;"></div>
                  </div>
                </div>
              </div>
              <div style="display:inline-flex;align-items:center;gap:14px;background:var(--dojo-slate);border:3px solid var(--round2-lime);border-radius:999px;padding:10px 26px;font-size:28px;font-weight:900;font-variant-numeric:tabular-nums;align-self:flex-start;">
                <span id="lobby-demo-count" style="color:var(--round2-lime);">142</span>
                <span>PLAYERS IN THE DOJO</span>
              </div>
            </div>

            <div style="background:rgba(6,10,20,0.68);border:2px solid rgba(143,248,255,0.25);border-radius:20px;padding:18px;height:100%;display:flex;flex-direction:column;gap:12px;">
              <div style="display:flex;justify-content:space-between;font-size:15px;font-weight:900;color:var(--round1-cyan);letter-spacing:0.06em;">
                <span>DOJO FIGHTERS</span><span style="color:var(--sunburst-gold);">UP TO 150</span>
              </div>
              <div id="lobby-mini-crowd" style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px;align-content:center;flex:1;"></div>
            </div>
          </div>

          <!-- Right: Presenter Open Space + Sliding Phone Join -->
          <div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:24px;position:relative;">
            <div id="phone-join" class="phone-frame" style="height:640px;transform:translateX(180px);opacity:0;transition:all 0.5s cubic-bezier(0.22,1.35,0.36,1);">
              <div class="phone-notch"></div>
              <div class="phone-body" style="justify-content:center;gap:16px;">
                <div style="font-family:var(--font-display);font-size:52px;color:var(--sunburst-gold);text-align:center;-webkit-text-stroke:3px var(--dojo-night);paint-order:stroke fill;">TEE K.O.</div>
                <div style="background:var(--dojo-slate);border:2px solid rgba(255,255,255,0.16);border-radius:18px;padding:18px;display:flex;flex-direction:column;gap:12px;">
                  <div style="font-size:12px;font-weight:800;color:var(--ink-muted);">ROOM CODE</div>
                  <div style="background:var(--dojo-night);border:2px solid var(--round1-cyan);border-radius:12px;padding:12px;font-size:22px;font-weight:900;letter-spacing:0.1em;">DOJO</div>
                  <div style="font-size:12px;font-weight:800;color:var(--ink-muted);">YOUR NAME</div>
                  <div id="phone-typed-name" style="background:var(--dojo-night);border:2px solid var(--sunburst-gold);border-radius:12px;padding:12px;font-size:22px;font-weight:900;min-height:52px;">&nbsp;</div>
                  <div id="phone-join-btn" style="background:var(--sunburst-gold);color:var(--dojo-night);text-align:center;font-weight:900;font-size:18px;padding:14px;border-radius:14px;border:3px solid var(--dojo-night);transition:transform 0.15s;">ENTER THE DOJO</div>
                </div>
              </div>
              ${selfieCamHtml()}
            </div>
          </div>
        </div>

        <!-- Animated Presenter Pointers & Kinetic Tags -->
        <div id="arrow-qr" class="pointer-arrow" data-aim="#demo-qr-el" data-side="top">${arrowSvg("#FFD23F", 0, 118)}</div>
        <div id="tag-qr" class="kinetic-tag" style="position:absolute;left:95px;top:855px;">1. SCAN QR CODE</div>

        <div id="arrow-code" class="pointer-arrow" data-aim="#demo-code-el" data-side="top">${arrowSvg("#8FF8FF", 0, 118)}</div>
        <div id="tag-code" class="kinetic-tag cyan" style="position:absolute;left:470px;top:855px;">2. ROOM CODE</div>

        <div id="tag-joined" class="kinetic-tag lime" style="position:absolute;right:165px;top:855px;">3. TAP TO JOIN!</div>
      `;

      const crowd = document.getElementById("lobby-mini-crowd");
      for (const p of DEMO_PLAYERS.slice(0, 11)) {
        const d = document.createElement("div");
        d.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:4px;";
        d.appendChild(renderAvatarMedallion(p, { assetBase: "./assets", size: 78 }));
        const nm = document.createElement("div");
        nm.style.cssText = "font-size:13px;font-weight:800;";
        nm.textContent = p.name;
        d.appendChild(nm);
        crowd.appendChild(d);
      }

      after(550, () => {
        document.getElementById("spot-qr")?.classList.add("show");
        document.getElementById("arrow-qr")?.classList.add("show");
        document.getElementById("tag-qr")?.classList.add("show");
        sfx.play("artOn", { gain: 0.75 });
      });
      after(1950, () => {
        document.getElementById("spot-qr")?.classList.remove("show");
        document.getElementById("arrow-qr")?.classList.remove("show");
        document.getElementById("spot-code")?.classList.add("show");
        document.getElementById("arrow-code")?.classList.add("show");
        document.getElementById("tag-code")?.classList.add("show");
        sfx.play("sloganOn", { gain: 0.8 });
      });
      after(3150, () => {
        const ph = document.getElementById("phone-join");
        if (ph) {
          ph.style.opacity = "1";
          ph.style.transform = "translateX(0)";
        }
        sfx.play("whoosh", { gain: 0.65 });
      });
      after(3750, () => {
        const nm = document.getElementById("phone-typed-name");
        if (nm) nm.textContent = "ALEX";
        const btn = document.getElementById("phone-join-btn");
        if (btn) btn.style.transform = "scale(0.95)";
      });
      after(4200, () => {
        const btn = document.getElementById("phone-join-btn");
        if (btn) {
          btn.style.transform = "scale(1)";
          btn.style.background = "var(--round2-lime)";
          btn.textContent = "YOU'RE IN!";
        }
        const cnt = document.getElementById("lobby-demo-count");
        if (cnt) cnt.textContent = "143";
        sfx.play("taskDone", { gain: 0.7 });
      });
      // Selfie: camera opens, shutter, photo crops into the avatar.
      const cam = document.querySelector("#phone-join .phone-cam");
      after(4900, () => {
        const tag = document.getElementById("tag-joined");
        if (tag) {
          tag.textContent = "3. SNAP A SELFIE!";
          tag.classList.add("show");
        }
      });
      runSelfieCam(cam, 4900);
      after(7400, () => {
        const d = document.createElement("div");
        d.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:4px;animation:heroPop 0.35s;";
        d.appendChild(makeSelfieMedallion(78, "#B8FF61"));
        const nm = document.createElement("div");
        nm.style.cssText = "font-size:13px;font-weight:900;color:var(--round2-lime);";
        nm.textContent = "ALEX";
        d.appendChild(nm);
        crowd.appendChild(d);
        sfx.play("joinPop", { gain: 0.85 });
      });
    },
  },

  // -----------------------------------------------------------------------
  // BEAT 3: Mobile Lobby — Yokai Character Picker & Selfie Avatar
  // -----------------------------------------------------------------------
  {
    id: "avatar-selfie",
    title: "LOBBY · YOKAI & SELFIE",
    durationMs: 8400,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/lobby.webp", "scrim");
      sfx.play("frameWipeOn", { gain: 0.7 });
      sceneRoot.innerHTML = `
        <div class="beat-header">
          <div class="beat-kicker">CUSTOMIZE YOUR FIGHTER</div>
          <h2 class="display-lg">PICK A YOKAI OR SNAP A SELFIE!</h2>
        </div>

        <div class="split-stage" style="justify-content:center;gap:110px;">
          <!-- Left: Portrait Phone Lobby Picker -->
          <div class="phone-frame" style="height:710px;">
            <div class="phone-notch"></div>
            <div class="phone-statusbar">
              <div style="display:flex;align-items:center;gap:10px;">
                <div id="ph-av-hdr"></div>
                <div>
                  <div style="font-size:15px;font-weight:900;">ALEX</div>
                  <div style="font-size:11px;font-weight:800;color:var(--round1-cyan);">LOBBY</div>
                </div>
              </div>
              <div style="width:12px;height:12px;border-radius:50%;background:var(--round2-lime);"></div>
            </div>
            <div class="phone-body">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;background:var(--dojo-night);padding:5px;border-radius:14px;">
                <div id="tab-yokai" style="text-align:center;padding:10px;border-radius:10px;font-size:13px;font-weight:900;background:var(--sunburst-gold);color:var(--dojo-night);">YOKAI FIGHTERS</div>
                <div id="tab-selfie" style="text-align:center;padding:10px;border-radius:10px;font-size:13px;font-weight:900;color:var(--ink-muted);">TAKE SELFIE</div>
              </div>

              <!-- View A: 16 Colorized Yokai -->
              <div id="view-yokai" style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:4px;"></div>

              <!-- View B: Selfie Camera Card -->
              <div id="view-selfie" hidden style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:var(--dojo-slate);border:2px solid rgba(255,255,255,0.14);border-radius:20px;padding:24px;">
                <div id="selfie-med-big"></div>
                <div style="font-size:15px;font-weight:700;color:var(--ink-muted);text-align:center;">Snap a front-camera photo! Appears on the Big Screen!</div>
                <div style="width:100%;text-align:center;padding:15px;border-radius:14px;background:var(--sunburst-gold);color:var(--dojo-night);font-weight:900;font-size:17px;border:3px solid var(--dojo-night);">TAKE SELFIE</div>
              </div>

              <div id="spot-av-area" class="spotlight-ring" style="left:10px;top:64px;right:10px;bottom:14px;"></div>
            </div>
            ${selfieCamHtml()}
          </div>

          <!-- Right: Open Presenter Callout Stage -->
          <div style="width:760px;display:flex;flex-direction:column;align-items:flex-start;gap:34px;">
            <div id="tag-yokai" class="kinetic-tag">16 YOKAI FIGHTERS</div>

            <div style="display:flex;align-items:center;gap:30px;opacity:0;transform:scale(0.7);transition:all 0.45s cubic-bezier(0.22,1.45,0.36,1);" id="selfie-zoom-card">
              <div id="zoom-med-slot"></div>
              <div style="display:flex;flex-direction:column;gap:14px;">
                <div id="tag-selfie" class="kinetic-tag lime">OR SNAP A SELFIE!</div>
                <div style="font-size:28px;font-weight:800;color:var(--dojo-paper);text-shadow:0 3px 8px #000;">Your face shows up live in the Lobby, Battles &amp; Winner Screen!</div>
              </div>
            </div>
          </div>
        </div>

        <div id="arrow-av" class="pointer-arrow" data-aim="#view-yokai" data-side="right">${arrowSvg("#FFD23F", 0, 134)}</div>
      `;

      const hdr = document.getElementById("ph-av-hdr");
      hdr.appendChild(renderAvatarMedallion(DEMO_PLAYERS[0], { assetBase: "./assets", size: 42 }));

      const yGrid = document.getElementById("view-yokai");
      for (const a of (assets?.avatars || []).slice(0, 16)) {
        const tile = document.createElement("div");
        tile.id = `yk-${a.id}`;
        tile.style.cssText =
          "display:flex;flex-direction:column;align-items:center;gap:4px;padding:7px 2px;border-radius:12px;background:var(--dojo-card);border:2.5px solid transparent;transition:all 0.2s;";
        tile.innerHTML = `<img src="./assets/avatars/${a.id}.svg" style="width:46px;height:46px;" /><span style="font-size:10px;font-weight:800;">${a.name}</span>`;
        yGrid.appendChild(tile);
      }

      document.getElementById("selfie-med-big").appendChild(makeSelfieMedallion(124, "#FFD23F"));
      document.getElementById("zoom-med-slot").appendChild(makeSelfieMedallion(168, "#B8FF61"));

      after(500, () => {
        const k = document.getElementById("yk-kappa");
        if (k) {
          k.style.borderColor = "var(--sunburst-gold)";
          k.style.background = "rgba(255,210,63,0.22)";
          k.style.transform = "scale(1.08)";
        }
        document.getElementById("spot-av-area")?.classList.add("show");
        document.getElementById("arrow-av")?.classList.add("show");
        document.getElementById("tag-yokai")?.classList.add("show");
        sfx.play("artOn", { gain: 0.75 });
      });

      after(2600, () => {
        const ty = document.getElementById("tab-yokai");
        const ts = document.getElementById("tab-selfie");
        if (ty && ts) {
          ty.style.background = "transparent";
          ty.style.color = "var(--ink-muted)";
          ts.style.background = "var(--sunburst-gold)";
          ts.style.color = "var(--dojo-night)";
        }
        document.getElementById("view-yokai").hidden = true;
        document.getElementById("view-selfie").hidden = false;

        document.getElementById("tag-selfie")?.classList.add("show");
      });
      // Tapping TAKE SELFIE opens the camera; it closes onto the selfie card once the avatar is set.
      const cam = sceneRoot.querySelector(".phone-cam");
      const done = runSelfieCam(cam, 3300);
      after(done + 1100, () => {
        cam?.classList.remove("on");
        hdr.innerHTML = "";
        hdr.appendChild(makeSelfieMedallion(42, "#B8FF61"));
        const zc = document.getElementById("selfie-zoom-card");
        if (zc) {
          zc.style.opacity = "1";
          zc.style.transform = "scale(1)";
        }
        document.getElementById("spot-av-area")?.classList.add("show", "lime");
        sfx.play("taskDone", { gain: 0.8 });
      });
    },
  },

  // -----------------------------------------------------------------------
  // BEAT 4: Stage 1 (> 32 Players) — Split Into Parallel Groups of 2–6
  // -----------------------------------------------------------------------
  {
    id: "stage1-groups",
    title: "STAGE 1 · GROUPS OF 2–6",
    durationMs: 5600,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/intro-island.webp", "scrim");
      sfx.play("whoosh", { gain: 0.8 });
      sceneRoot.innerHTML = `
        <div class="beat-header">
          <div class="beat-kicker gold">STAGE 1 · MORE THAN 32 PLAYERS</div>
          <h2 class="display-lg">EVERYONE SPLITS INTO GROUPS OF 2–6!</h2>
        </div>

        <div class="groups-grid">
          <div id="pod-a" class="group-pod">
            <div id="spot-pod-a" class="spotlight-ring" style="inset:-8px;border-radius:32px;"></div>
            <div class="group-pod-title">GROUP A</div>
            <div class="group-avatars" id="pod-a-av"></div>
            <div style="font-size:20px;font-weight:800;color:var(--round1-cyan);">5 FIGHTERS · 1 WINNER</div>
          </div>
          <div id="pod-b" class="group-pod">
            <div class="group-pod-title">GROUP B</div>
            <div class="group-avatars" id="pod-b-av"></div>
            <div style="font-size:20px;font-weight:800;color:var(--round1-cyan);">5 FIGHTERS · 1 WINNER</div>
          </div>
          <div id="pod-c" class="group-pod">
            <div class="group-pod-title">GROUP C ...</div>
            <div class="group-avatars" id="pod-c-av"></div>
            <div style="font-size:20px;font-weight:800;color:var(--sunburst-gold);">UP TO 30 PARALLEL GROUPS!</div>
          </div>
        </div>

        <div id="arrow-pod" class="pointer-arrow" data-aim="#pod-a" data-side="bottom">${arrowSvg("#FFD23F", 0, 126)}</div>

        <div style="position:absolute;bottom:92px;left:84px;right:84px;display:flex;justify-content:center;gap:28px;z-index:20;">
          <div id="tag-gt32" class="kinetic-tag crimson">&gt; 32 PLAYERS</div>
          <div id="tag-g26" class="kinetic-tag">GROUPS OF 2–6</div>
          <div id="tag-gwin" class="kinetic-tag lime">WINNERS ADVANCE!</div>
        </div>
      `;

      const fillPod = (id, list) => {
        const el = document.getElementById(id);
        for (const p of list) {
          const item = document.createElement("div");
          item.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:6px;";
          item.appendChild(renderAvatarMedallion(p, { assetBase: "./assets", size: 88 }));
          const nm = document.createElement("div");
          nm.style.cssText = "font-size:15px;font-weight:800;";
          nm.textContent = p.name;
          item.appendChild(nm);
          el.appendChild(item);
        }
      };
      fillPod("pod-a-av", DEMO_PLAYERS.slice(0, 5));
      fillPod("pod-b-av", DEMO_PLAYERS.slice(5, 10));
      fillPod("pod-c-av", DEMO_PLAYERS.slice(10, 15));

      after(350, () => {
        document.getElementById("pod-a")?.classList.add("show");
        document.getElementById("tag-gt32")?.classList.add("show");
        sfx.play("joinPop", { gain: 0.75 });
      });
      after(750, () => {
        document.getElementById("pod-b")?.classList.add("show");
        sfx.play("joinPop", { gain: 0.75 });
      });
      after(1150, () => {
        document.getElementById("pod-c")?.classList.add("show");
        document.getElementById("tag-g26")?.classList.add("show");
        sfx.play("joinPop", { gain: 0.75 });
      });
      after(1850, () => {
        document.getElementById("pod-a")?.classList.add("highlight");
        document.getElementById("spot-pod-a")?.classList.add("show");
        document.getElementById("arrow-pod")?.classList.add("show");
        document.getElementById("tag-gwin")?.classList.add("show");
        sfx.play("taskDone", { gain: 0.8 });
      });
    },
  },

  // -----------------------------------------------------------------------
  // BEAT 5: Stage 1 — Draw Over a Pre-Made Base Template
  // -----------------------------------------------------------------------
  {
    id: "stage1-draw",
    title: "STAGE 1 · REMIX TEMPLATE",
    durationMs: 5600,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/biome-sakura.webp", "scrim");
      sfx.play("frameWipeOn", { gain: 0.7 });
      sceneRoot.innerHTML = `
        <div class="beat-header">
          <div class="beat-kicker">STAGE 1 · FAST REMIX</div>
          <h2 class="display-lg">DRAW ON TOP OF A BASE IMAGE!</h2>
        </div>

        <div class="split-stage" style="justify-content:center;gap:120px;">
          <!-- Left: Portrait Phone Remix Canvas -->
          <div class="phone-frame" style="height:710px;">
            <div class="phone-notch"></div>
            <div class="phone-body">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;background:var(--dojo-night);padding:5px;border-radius:12px;">
                <div style="text-align:center;padding:8px;border-radius:8px;font-size:12px;font-weight:900;background:var(--sunburst-gold);color:var(--dojo-night);">1. REMIX ART</div>
                <div style="text-align:center;padding:8px;border-radius:8px;font-size:12px;font-weight:900;color:var(--ink-muted);">2. PICK SLOGAN →</div>
              </div>

              <!-- Base Template Strip -->
              <div id="tut-tpl-strip" style="display:flex;gap:10px;padding:4px 0;"></div>

              <!-- 320x320 Live Canvas over Teal Shirt Backdrop -->
              <div style="position:relative;width:324px;height:324px;margin:4px auto;">
                <div style="position:relative;width:100%;height:100%;border-radius:18px;background:#1A6B73;border:3px solid rgba(255,255,255,0.3);overflow:hidden;">
                  <canvas id="tut-base-cvs" width="320" height="320" style="position:absolute;inset:0;width:100%;height:100%;"></canvas>
                  <canvas id="tut-draw-cvs" width="320" height="320" style="position:absolute;inset:0;width:100%;height:100%;"></canvas>
                </div>
                <div id="spot-cvs" class="spotlight-ring cyan" style="inset:-5px;border-radius:21px;"></div>
              </div>

              <!-- 8 Inks + S/M/L -->
              <div id="tut-inks-bar" style="display:flex;align-items:center;justify-content:space-between;padding:4px 2px;"></div>

              <div style="background:var(--sunburst-gold);color:var(--dojo-night);text-align:center;font-weight:900;font-size:16px;padding:13px;border-radius:14px;border:3px solid var(--dojo-night);margin-top:auto;">NEXT: PICK SLOGAN →</div>
            </div>
          </div>

          <!-- Right: Clean Presenter Callout Area -->
          <div style="width:740px;display:flex;flex-direction:column;align-items:flex-start;gap:36px;">
            <div id="tag-tpl" class="kinetic-tag">1. PICK A BASE IMAGE</div>
            <div id="tag-brush" class="kinetic-tag cyan">2. DRAW OVER IT!</div>
            <div style="background:rgba(11,18,32,0.86);border:3px solid rgba(255,255,255,0.2);border-radius:22px;padding:24px 28px;font-size:28px;font-weight:800;line-height:1.35;color:var(--dojo-paper);box-shadow:0 16px 36px rgba(0,0,0,0.5);">
              Fast and funny: every player starts with a curated base drawing so Stage 1 stays super snappy!
            </div>
          </div>
        </div>

        <div id="arrow-tpl" class="pointer-arrow" data-aim="#tut-tpl-strip" data-side="right">${arrowSvg("#FFD23F", 0, 126)}</div>
        <div id="arrow-brush" class="pointer-arrow" data-aim="#tut-inks-bar" data-side="right">${arrowSvg("#8FF8FF", 0, 134)}</div>
      `;

      // Render 3 real extracted template thumbnails (tid 3, 2, 6)
      const strip = document.getElementById("tut-tpl-strip");
      for (const [idx, tid] of [3, 2, 6].entries()) {
        const wrap = document.createElement("div");
        wrap.style.cssText = "position:relative;width:72px;height:72px;flex-shrink:0;";
        const c = document.createElement("canvas");
        c.width = 72;
        c.height = 72;
        c.style.cssText = `display:block;width:72px;height:72px;border-radius:12px;background:#626060;border:3px solid ${idx === 0 ? "var(--sunburst-gold)" : "rgba(255,255,255,0.2)"};`;
        const tpl = assets?.templatesById?.get(tid);
        if (tpl?.s) drawStrokesToCanvas(c.getContext("2d"), tpl.s, 72, 72, 1.0);
        wrap.appendChild(c);
        if (idx === 0) {
          const ring = document.createElement("div");
          ring.id = "spot-tpl";
          ring.className = "spotlight-ring";
          ring.style.cssText = "inset:-5px;border-radius:15px;";
          wrap.appendChild(ring);
        }
        strip.appendChild(wrap);
      }

      // Render 8 ink swatches
      const inkBar = document.getElementById("tut-inks-bar");
      const inks = ["#000000", "#FFFFFF", "#F32938", "#F8E655", "#44D582", "#0046AE", "#FF7A1A", "#B54CFF"];
      inkBar.innerHTML =
        `<div style="display:flex;gap:5px;">${inks
          .map(
            (hex, i) =>
              `<div style="width:27px;height:27px;border-radius:50%;background:${hex};border:2.5px solid ${i === 3 ? "var(--sunburst-gold)" : "rgba(255,255,255,0.35)"};"></div>`
          )
          .join("")}</div>` +
        `<div style="display:flex;gap:4px;"><span style="padding:4px 8px;border-radius:7px;background:var(--dojo-card);font-size:11px;font-weight:900;">S</span><span style="padding:4px 8px;border-radius:7px;background:var(--round1-cyan);color:var(--dojo-night);font-size:11px;font-weight:900;">M</span><span style="padding:4px 8px;border-radius:7px;background:var(--dojo-card);font-size:11px;font-weight:900;">L</span></div>`;

      // Draw real base template tid=3 onto base canvas
      const baseCvs = document.getElementById("tut-base-cvs");
      const baseTpl = assets?.templatesById?.get(3);
      if (baseTpl?.s) drawStrokesToCanvas(baseCvs.getContext("2d"), baseTpl.s, 320, 320, 1.0);

      const drawCtx = document.getElementById("tut-draw-cvs").getContext("2d");

      after(500, () => {
        document.getElementById("spot-tpl")?.classList.add("show");
        document.getElementById("arrow-tpl")?.classList.add("show");
        document.getElementById("tag-tpl")?.classList.add("show");
        sfx.play("artOn", { gain: 0.75 });
      });

      after(1750, () => {
        document.getElementById("spot-tpl")?.classList.remove("show");
        document.getElementById("arrow-tpl")?.classList.remove("show");
        document.getElementById("spot-cvs")?.classList.add("show");
        document.getElementById("arrow-brush")?.classList.add("show");
        document.getElementById("tag-brush")?.classList.add("show");
        sfx.play("artOn", { gain: 0.8 });

        // Animate progressive strokes drawn live over the base image!
        const start = performance.now();
        const dur = 1600;
        function step(now) {
          const p = Math.min(1, (now - start) / dur);
          drawCtx.clearRect(0, 0, 320, 320);
          drawStrokesToCanvas(drawCtx, REMIX_STROKES, 320, 320, p);
          if (p < 1) activeRafs.push(requestAnimationFrame(step));
        }
        activeRafs.push(requestAnimationFrame(step));
      });
    },
  },

  // -----------------------------------------------------------------------
  // BEAT 6: Stage 1 — Pick Pre-Filled Slogan & Assemble Shirt
  // -----------------------------------------------------------------------
  {
    id: "stage1-slogan",
    title: "STAGE 1 · PICK SLOGAN",
    durationMs: 5200,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/biome-sakura.webp", "scrim");
      sfx.play("whoosh", { gain: 0.68 });
      sceneRoot.innerHTML = `
        <div class="beat-header">
          <div class="beat-kicker gold">STAGE 1 · INSTANT ASSEMBLY</div>
          <h2 class="display-lg">PAIR A PRE-FILLED SLOGAN &amp; SUBMIT!</h2>
        </div>

        <div class="split-stage" style="justify-content:center;gap:120px;">
          <!-- Left: Phone Step 2 Slogan Chips -->
          <div class="phone-frame" style="height:700px;">
            <div class="phone-notch"></div>
            <div class="phone-body">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;background:var(--dojo-night);padding:5px;border-radius:12px;">
                <div style="text-align:center;padding:8px;border-radius:8px;font-size:12px;font-weight:900;color:var(--ink-muted);">← 1. REMIX ART</div>
                <div style="text-align:center;padding:8px;border-radius:8px;font-size:12px;font-weight:900;background:var(--sunburst-gold);color:var(--dojo-night);">2. PICK SLOGAN</div>
              </div>
              <div id="ph-mini-shirt" style="width:205px;margin:4px auto;"></div>
              <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;">
                <div class="s1-demo-chip" style="padding:12px 14px;border-radius:12px;background:var(--dojo-paper);color:var(--dojo-night);font-weight:900;font-size:14px;">WHAT'RE YOU LOOKING AT?</div>
                <div id="chip-picked" class="s1-demo-chip" style="padding:12px 14px;border-radius:12px;background:var(--dojo-paper);color:var(--dojo-night);font-weight:900;font-size:14px;transition:all 0.25s;">CERTIFIED NOODLE MASTER</div>
                <div class="s1-demo-chip" style="padding:12px 14px;border-radius:12px;background:var(--dojo-paper);color:var(--dojo-night);font-weight:900;font-size:14px;">JOIN THE REVOLUTION</div>
                <div class="s1-demo-chip" style="padding:12px 14px;border-radius:12px;background:var(--dojo-paper);color:var(--dojo-night);font-weight:900;font-size:14px;">I WOKE UP LIKE THIS.</div>
              </div>
              <div id="s1-lock-btn" style="background:var(--round2-lime);color:var(--dojo-night);text-align:center;font-weight:900;font-size:16px;padding:14px;border-radius:14px;border:3px solid var(--dojo-night);margin-top:auto;">SUBMIT SHIRT</div>
            </div>
          </div>

          <!-- Right: Giant Hero Live T-Shirt Preview -->
          <div style="width:620px;display:flex;flex-direction:column;align-items:center;gap:26px;">
            <div id="hero-assembled-shirt" style="width:490px;transform:scale(0.86);opacity:0.4;transition:all 0.45s cubic-bezier(0.22,1.45,0.36,1);"></div>
            <div style="display:flex;gap:18px;flex-wrap:nowrap;">
              <div id="tag-pick-sl" class="kinetic-tag" style="white-space:nowrap;font-size:34px;">TAP A SLOGAN</div>
              <div id="tag-lock-s1" class="kinetic-tag lime" style="white-space:nowrap;font-size:34px;">SHIRT READY! ✓</div>
            </div>
          </div>
        </div>

        <div id="arrow-chip" class="pointer-arrow" data-aim="#chip-picked" data-side="right">${arrowSvg("#FFD23F", 0, 126)}</div>
      `;

      const phShirt = document.getElementById("ph-mini-shirt");
      const heroShirt = document.getElementById("hero-assembled-shirt");
      renderShirt(phShirt, { bg: "#1A6B73", baseId: 3, s: REMIX_STROKES, sloganText: "" }, { assetBase: "./assets" });
      renderShirt(heroShirt, { bg: "#1A6B73", baseId: 3, s: REMIX_STROKES, sloganText: "" }, { assetBase: "./assets" });

      after(650, () => {
        document.getElementById("spot-chip")?.classList.add("show");
        document.getElementById("arrow-chip")?.classList.add("show");
        document.getElementById("tag-pick-sl")?.classList.add("show");
        const ch = document.getElementById("chip-picked");
        if (ch) {
          ch.style.background = "var(--sunburst-gold)";
          ch.style.boxShadow = "0 0 0 3px var(--dojo-night), 0 0 0 6px var(--sunburst-gold), 0 8px 18px rgba(0,0,0,0.5)";
          ch.style.transform = "scale(1.02)";
        }
        renderShirt(
          phShirt,
          { bg: "#1A6B73", baseId: 3, s: REMIX_STROKES, sloganText: "CERTIFIED NOODLE MASTER" },
          { assetBase: "./assets" }
        );
        renderShirt(
          heroShirt,
          { bg: "#1A6B73", baseId: 3, s: REMIX_STROKES, sloganText: "CERTIFIED NOODLE MASTER" },
          { assetBase: "./assets" }
        );
        heroShirt.style.opacity = "1";
        heroShirt.style.transform = "scale(1)";
        sfx.play("sloganOn", { gain: 0.85 });
      });

      after(2200, () => {
        document.getElementById("tag-lock-s1")?.classList.add("show");
        const btn = document.getElementById("s1-lock-btn");
        if (btn) btn.textContent = "SHIRT SUBMITTED! ✓";
        sfx.play("taskDone", { gain: 0.85 });
      });
    },
  },

  // -----------------------------------------------------------------------
  // BEAT 7: Stage 1 — Cross-Group Voting (Zero Self-Voting!)
  // -----------------------------------------------------------------------
  {
    id: "stage1-crossvote",
    title: "STAGE 1 · CROSS-GROUP VOTE",
    durationMs: 5800,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/biome-swamp.webp", "scrim");
      sfx.play("frameWipeOn", { gain: 0.72 });
      sceneRoot.innerHTML = `
        <div class="beat-header">
          <div class="beat-kicker lime">STAGE 1 · ZERO SELF-VOTING</div>
          <h2 class="display-lg">YOUR SHIRTS GO TO ANOTHER GROUP TO VOTE!</h2>
        </div>

        <div class="cross-vote-stage">
          <!-- Left: Group A Shirts -->
          <div class="vote-box source">
            <div class="group-pod-title" style="color:var(--round1-cyan);">GROUP A'S SHIRTS</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;width:100%;">
              <div id="cv-sh-1" style="width:100%;"></div>
              <div id="cv-sh-2" style="width:100%;"></div>
            </div>
            <div style="font-size:22px;font-weight:800;color:var(--ink-muted);">Group A NEVER votes on itself!</div>
          </div>

          <!-- Center Flow Arrow -->
          <div style="display:flex;flex-direction:column;align-items:center;gap:14px;">
            ${arrowSvg("#FFD23F", 0, 175)}
            <div id="tag-noself" class="kinetic-tag crimson" style="font-size:30px;padding:10px 18px;text-align:center;">NO SELF-VOTING!</div>
          </div>

          <!-- Right: Group B Voters -->
          <div class="vote-box target" style="position:relative;">
            <div class="group-pod-title" style="color:var(--round2-lime);">GROUP B VOTES!</div>
            <div id="cv-voters" style="display:flex;gap:14px;justify-content:center;"></div>
            <div id="cv-ballot-slot" style="width:265px;min-height:245px;display:flex;align-items:center;justify-content:center;border:3px dashed rgba(184,255,97,0.45);border-radius:20px;padding:10px;">
              <span style="font-size:20px;font-weight:800;color:var(--ink-muted);">INCOMING BALLOT...</span>
            </div>
            <div id="spot-cv-win" class="spotlight-ring lime" style="inset:-6px;border-radius:30px;"></div>
          </div>
        </div>

        <!-- Flying Shirt Animation Across Screen -->
        <div id="fly-shirt" class="fly-shirt-anim"></div>

        <div style="position:absolute;bottom:92px;left:0;right:0;display:flex;justify-content:center;gap:24px;z-index:22;">
          <div id="tag-sent" class="kinetic-tag cyan">GROUP A → GROUP B</div>
          <div id="tag-adv" class="kinetic-tag lime">TOP SHIRT ADVANCES!</div>
        </div>
      `;

      const shirt1 = { bg: "#1A6B73", baseId: 3, s: REMIX_STROKES, sloganText: "CERTIFIED NOODLE MASTER" };
      const shirt2 = { bg: "#B81D2A", baseId: 2, s: [[3, 10, 40, 60, 270, 60]], sloganText: "YASSSS QUEEN!" };
      renderShirt(document.getElementById("cv-sh-1"), shirt1, { assetBase: "./assets" });
      renderShirt(document.getElementById("cv-sh-2"), shirt2, { assetBase: "./assets" });
      renderShirt(document.getElementById("fly-shirt"), shirt1, { assetBase: "./assets" });

      const voters = document.getElementById("cv-voters");
      for (const p of DEMO_PLAYERS.slice(5, 10)) {
        voters.appendChild(renderAvatarMedallion(p, { assetBase: "./assets", size: 76 }));
      }

      after(500, () => {
        document.getElementById("tag-noself")?.classList.add("show");
        document.getElementById("tag-sent")?.classList.add("show");
        document.getElementById("fly-shirt")?.classList.add("fly");
        sfx.play("shirtFlyIn", { gain: 0.8 });
      });

      after(1550, () => {
        const fly = document.getElementById("fly-shirt");
        if (fly) fly.style.opacity = "0";
        const slot = document.getElementById("cv-ballot-slot");
        if (slot) {
          slot.innerHTML = `<div id="cv-landed" style="width:235px;"></div>`;
          renderShirt(document.getElementById("cv-landed"), shirt1, { assetBase: "./assets" });
        }
        sfx.play("votePop", { gain: 0.85 });
      });

      after(2600, () => {
        document.getElementById("spot-cv-win")?.classList.add("show");
        document.getElementById("tag-adv")?.classList.add("show");
        sfx.play("matchWin", { gain: 0.8 });
      });
    },
  },

  // -----------------------------------------------------------------------
  // BEAT 8: Stage 2 (< 32 Players) — Main Game Transition & Unlocked Tools
  // -----------------------------------------------------------------------
  {
    id: "stage2-unlock",
    title: "STAGE 2 · < 32 FINALS",
    durationMs: 6000,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/biome-snow.webp", "scrim");
      triggerFlashAndShake();
      sfx.play("introExplosion", { gain: 0.78 });
      sceneRoot.innerHTML = `
        <div class="beat-header" style="right:260px;display:flex;align-items:flex-end;justify-content:space-between;">
          <div>
            <div class="beat-kicker crimson">CHAPTER TWO · BELOW 32 PLAYERS!</div>
            <h2 class="display-lg">BIG-SCREEN FINALS UNLOCKED!</h2>
          </div>
          <div style="display:flex;align-items:center;gap:18px;background:rgba(11,18,32,0.92);border:4px solid var(--sunburst-gold);border-radius:22px;padding:12px 26px;box-shadow:0 12px 28px rgba(0,0,0,0.6);">
            <span style="font-size:32px;font-weight:900;color:var(--ink-muted);text-decoration:line-through;">150</span>
            <span style="font-size:32px;font-weight:900;color:var(--sunburst-gold);">→</span>
            <span style="font-family:var(--font-display);font-size:56px;color:var(--round2-lime);line-height:0.95;">&lt; 32 FINALISTS!</span>
          </div>
        </div>

        <div class="unlock-grid">
          <!-- Left Card: Drawing Freedom -->
          <div id="ul-draw" class="unlock-card">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div class="group-pod-title" style="color:var(--round1-cyan);font-size:46px;">1. DRAWING UNLOCKED</div>
              <div id="tag-ul-draw" class="kinetic-tag cyan" style="font-size:28px;padding:8px 18px;">YOUR CHOICE!</div>
            </div>
            <div class="unlock-or-row">
              <div style="display:flex;flex-direction:column;align-items:center;gap:12px;">
                <div style="width:280px;height:280px;border-radius:20px;background:#4E2A68;border:4px solid var(--sunburst-gold);overflow:hidden;box-shadow:0 12px 26px rgba(0,0,0,0.5);">
                  <canvas id="ul-scratch-cvs" width="320" height="320" style="width:100%;height:100%;"></canvas>
                </div>
                <div style="font-family:var(--font-display);font-size:34px;color:var(--sunburst-gold);">DRAW FROM SCRATCH</div>
              </div>
              <div class="or-badge">OR</div>
              <div style="display:flex;flex-direction:column;align-items:center;gap:12px;">
                <div style="width:280px;height:280px;border-radius:20px;background:#1A6B73;border:4px solid var(--round1-cyan);overflow:hidden;box-shadow:0 12px 26px rgba(0,0,0,0.5);">
                  <canvas id="ul-tpl-cvs" width="320" height="320" style="width:100%;height:100%;"></canvas>
                </div>
                <div style="font-family:var(--font-display);font-size:34px;color:var(--round1-cyan);">OVER BASE IMAGE</div>
              </div>
            </div>
            <div id="spot-ul-draw" class="spotlight-ring cyan" style="inset:-6px;border-radius:32px;"></div>
          </div>

          <!-- Right Card: Slogan Freedom -->
          <div id="ul-slogan" class="unlock-card gold">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div class="group-pod-title" style="font-size:46px;">2. SLOGANS UNLOCKED</div>
              <div id="tag-ul-sl" class="kinetic-tag" style="font-size:28px;padding:8px 18px;">TYPE OR TAP!</div>
            </div>
            <div class="unlock-or-row">
              <div style="display:flex;flex-direction:column;gap:14px;background:rgba(22,32,51,0.9);border:3px solid var(--sunburst-gold);border-radius:20px;padding:22px;">
                <div style="font-size:15px;font-weight:900;color:var(--sunburst-gold);letter-spacing:0.08em;">WRITE CUSTOM SLOGAN</div>
                <div id="ul-typed" style="background:var(--dojo-night);border:3px solid var(--sunburst-gold);border-radius:14px;padding:18px;font-size:24px;font-weight:900;min-height:92px;color:#fff;">&nbsp;</div>
                <div style="background:var(--sunburst-gold);color:var(--dojo-night);text-align:center;font-weight:900;font-size:16px;padding:12px;border-radius:12px;">SUBMIT CUSTOM</div>
              </div>
              <div class="or-badge">OR</div>
              <div style="display:flex;flex-direction:column;gap:12px;">
                <div style="font-size:15px;font-weight:900;color:var(--round2-lime);letter-spacing:0.08em;">PICK PRE-FILLED</div>
                <div style="padding:16px;border-radius:14px;background:var(--dojo-paper);color:var(--dojo-night);font-weight:900;font-size:17px;">DON'T TELL MOM</div>
                <div style="padding:16px;border-radius:14px;background:var(--sunburst-gold);color:var(--dojo-night);font-weight:900;font-size:17px;border:3px solid var(--dojo-night);">MAXIMUM SHIRT ENERGY</div>
                <div style="padding:16px;border-radius:14px;background:var(--dojo-paper);color:var(--dojo-night);font-weight:900;font-size:17px;">DOUBLE RAINBOW</div>
              </div>
            </div>
            <div id="spot-ul-sl" class="spotlight-ring" style="inset:-6px;border-radius:32px;"></div>
          </div>
        </div>
      `;

      // Paint template preview
      const tCtx = document.getElementById("ul-tpl-cvs").getContext("2d");
      const baseTpl = assets?.templatesById?.get(3);
      if (baseTpl?.s) drawStrokesToCanvas(tCtx, baseTpl.s, 320, 320, 1.0);
      drawStrokesToCanvas(tCtx, REMIX_STROKES, 320, 320, 1.0);

      const sCtx = document.getElementById("ul-scratch-cvs").getContext("2d");

      after(450, () => {
        document.getElementById("ul-draw")?.classList.add("show");
        document.getElementById("tag-ul-draw")?.classList.add("show");
        document.getElementById("spot-ul-draw")?.classList.add("show");
        sfx.play("artOn", { gain: 0.8 });

        const st = performance.now();
        function drawStep(now) {
          const p = Math.min(1, (now - st) / 1100);
          sCtx.clearRect(0, 0, 320, 320);
          drawStrokesToCanvas(sCtx, SCRATCH_STROKES, 320, 320, p);
          if (p < 1) activeRafs.push(requestAnimationFrame(drawStep));
        }
        activeRafs.push(requestAnimationFrame(drawStep));
      });

      after(1950, () => {
        document.getElementById("spot-ul-draw")?.classList.remove("show");
        document.getElementById("ul-slogan")?.classList.add("show");
        document.getElementById("tag-ul-sl")?.classList.add("show");
        document.getElementById("spot-ul-sl")?.classList.add("show");
        sfx.play("sloganOn", { gain: 0.85 });

        const phrase = "FEAR THE TINY KAPPA";
        const el = document.getElementById("ul-typed");
        let i = 0;
        function typeNext() {
          if (!el) return;
          i++;
          el.textContent = phrase.slice(0, i) + (i < phrase.length ? "|" : "");
          if (i < phrase.length) after(55, typeNext);
        }
        typeNext();
      });
    },
  },

  // -----------------------------------------------------------------------
  // BEAT 9: Stage 2 — Big-Screen Head-to-Head T-Shirt Battle, Vote Surge & K.O.!
  // -----------------------------------------------------------------------
  {
    id: "stage2-battle",
    title: "STAGE 2 · T-SHIRT BATTLE",
    durationMs: 6800,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/arena-r1.webp", "arena-scrim");
      sfx.play("shirtFlyIn", { gain: 0.85 });
      sceneRoot.innerHTML = `
        <div class="beat-header">
          <div class="beat-kicker crimson">THE GAUNTLET · HEAD-TO-HEAD</div>
          <h2 class="display-lg" id="battle-headline">TWO SHIRTS ENTER — ONE SURVIVES!</h2>
        </div>

        <div class="battle-stage">
          <!-- Left Fighter -->
          <div class="battle-col">
            <div id="win-sun" class="sunburst-halo" style="opacity:0;transition:opacity 0.4s;"></div>
            <div id="bat-left" class="battle-shirt-box enter-l"></div>
            <div style="display:inline-flex;align-items:center;gap:14px;padding:8px 24px 8px 10px;border-radius:999px;background:rgba(11,18,32,0.9);border:3.5px solid var(--round1-cyan);z-index:4;">
              <div id="bat-av-l"></div>
              <span style="font-size:28px;font-weight:900;">KAI</span>
            </div>
          </div>

          <!-- Center Lightning & VS -->
          <div style="position:relative;display:flex;align-items:center;justify-content:center;height:100%;">
            <div id="bat-bolt" style="position:absolute;opacity:0;transition:opacity 0.2s;">${LIGHTNING_SVG}</div>
            <div id="bat-vs" style="position:relative;z-index:4;font-family:var(--font-display);font-size:138px;color:var(--ko-crimson);-webkit-text-stroke:9px var(--sunburst-gold);paint-order:stroke fill;text-shadow:0 12px 0 var(--dojo-night);opacity:0;">VS</div>
          </div>

          <!-- Right Fighter -->
          <div class="battle-col">
            <div id="bat-right" class="battle-shirt-box enter-r"></div>
            <div id="bat-ko-fx" class="ko-overlay" hidden>
              <div class="katana-slash"></div>
              <div class="ko-stamp">K.O.!</div>
            </div>
            <div style="display:inline-flex;align-items:center;gap:14px;padding:8px 24px 8px 10px;border-radius:999px;background:rgba(11,18,32,0.9);border:3.5px solid var(--ko-crimson);z-index:4;">
              <div id="bat-av-r"></div>
              <span style="font-size:28px;font-weight:900;">ECHO</span>
            </div>
          </div>
        </div>

        <!-- Bottom Live Vote Meter -->
        <div class="tug-bar-tut" style="margin-bottom:46px;">
          <div id="tug-av-l"></div>
          <div class="tug-track" style="position:relative;overflow:visible;">
            <div style="display:flex;width:100%;height:100%;border-radius:14px;overflow:hidden;">
              <div id="tug-l" class="tug-l" style="width:50%;">KAI · 50%</div>
              <div id="tug-r" class="tug-r" style="width:50%;">50% · ECHO</div>
            </div>
            <div id="spot-tug" class="spotlight-ring" style="inset:-6px;border-radius:19px;"></div>
          </div>
          <div id="tug-av-r"></div>
        </div>
        <div id="tag-bat-vote" class="kinetic-tag" style="position:absolute;left:760px;bottom:206px;z-index:25;">ALL 150 VOTE LIVE!</div>
        <div id="tag-bat-ko" class="kinetic-tag lime" style="position:absolute;left:185px;top:245px;z-index:25;">WINNER STAYS ON!</div>
      `;

      const leftShirt = { bg: "#4E2A68", baseId: null, s: SCRATCH_STROKES, sloganText: "FEAR THE TINY KAPPA" };
      const rightShirt = { bg: "#F4F4F0", baseId: 2, s: [[2, 11, 55, 65, 265, 65]], sloganText: "MAXIMUM SHIRT ENERGY" };

      document.getElementById("bat-av-l").appendChild(renderAvatarMedallion(DEMO_PLAYERS[0], { assetBase: "./assets", size: 54 }));
      document.getElementById("bat-av-r").appendChild(renderAvatarMedallion(DEMO_PLAYERS[5], { assetBase: "./assets", size: 54 }));
      document.getElementById("tug-av-l").appendChild(renderAvatarMedallion(DEMO_PLAYERS[0], { assetBase: "./assets", size: 60 }));
      document.getElementById("tug-av-r").appendChild(renderAvatarMedallion(DEMO_PLAYERS[5], { assetBase: "./assets", size: 60 }));

      renderShirt(document.getElementById("bat-left"), leftShirt, { assetBase: "./assets", animateMs: 850 });
      renderShirt(document.getElementById("bat-right"), rightShirt, { assetBase: "./assets", animateMs: 850 });

      after(1150, () => {
        triggerFlashAndShake();
        const bolt = document.getElementById("bat-bolt");
        const vs = document.getElementById("bat-vs");
        if (bolt) bolt.style.opacity = "1";
        if (vs) {
          vs.style.opacity = "1";
          vs.style.animation = "koSlam 0.35s cubic-bezier(0.22,1.5,0.36,1)";
        }
        sfx.play("lightningStrike", { gain: 0.78 });
      });

      after(2350, () => {
        document.getElementById("spot-tug")?.classList.add("show");
        document.getElementById("tag-bat-vote")?.classList.add("show");
        const tl = document.getElementById("tug-l");
        const tr = document.getElementById("tug-r");
        if (tl && tr) {
          tl.style.width = "78%";
          tl.textContent = "KAI · 78%";
          tr.style.width = "22%";
          tr.textContent = "22% · ECHO";
        }
        sfx.play("flowersMove", { gain: 0.8 });
      });

      after(3950, () => {
        triggerFlashAndShake();
        document.getElementById("spot-tug")?.classList.remove("show");
        document.getElementById("tag-bat-vote")?.classList.remove("show");
        const hl = document.getElementById("battle-headline");
        if (hl) hl.textContent = "KAI WINS BY K.O.!";
        document.getElementById("win-sun").style.opacity = "1";
        document.getElementById("bat-left")?.classList.add("win-punch");

        // Morph losing right shirt into authentic 4-piece katana-sliced shirt!
        const br = document.getElementById("bat-right");
        br?.classList.add("lose-recoil");
        renderShirt(br, rightShirt, { assetBase: "./assets", sliced: true });
        document.getElementById("bat-ko-fx").hidden = false;
        document.getElementById("tag-bat-ko")?.classList.add("show");
        sfx.play("shirtSlice", { gain: 0.82 });
        after(180, () => sfx.play("matchWin", { gain: 0.85 }));
      });
    },
  },

  // -----------------------------------------------------------------------
  // BEAT 10: Championship Spotlight & Clean "Ready to Play" Hold Frame
  // -----------------------------------------------------------------------
  {
    id: "outro",
    title: "CHAMPION · READY TO PLAY",
    durationMs: 6500,
    isHoldEnd: true,
    showBug: false,
    render() {
      setBg("./assets/backgrounds/postgame.webp", "scrim");
      sfx.play("roundWinBumper", { gain: 0.78 });
      sceneRoot.innerHTML = `
        <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;padding:48px 84px;">
          <h1 class="display-xl" style="position:relative;z-index:4;">TOURNAMENT CHAMPION!</h1>

          <div style="position:relative;display:flex;align-items:center;justify-content:center;">
            <div class="sunburst-halo" style="width:740px;height:740px;margin-left:-370px;margin-top:-370px;"></div>
            <div id="outro-champ-shirt" style="width:500px;position:relative;z-index:3;animation:heroPop 0.55s cubic-bezier(0.22,1.4,0.36,1);"></div>
          </div>

          <div style="display:flex;gap:26px;position:relative;z-index:4;">
            <div id="oc-des" style="display:flex;align-items:center;gap:14px;padding:12px 24px 12px 14px;border-radius:20px;background:rgba(11,18,32,0.9);border:3px solid var(--sunburst-gold);"></div>
            <div id="oc-art" style="display:flex;align-items:center;gap:14px;padding:12px 24px 12px 14px;border-radius:20px;background:rgba(11,18,32,0.9);border:3px solid var(--round1-cyan);"></div>
            <div id="oc-wri" style="display:flex;align-items:center;gap:14px;padding:12px 24px 12px 14px;border-radius:20px;background:rgba(11,18,32,0.9);border:3px solid var(--round2-lime);"></div>
          </div>

          <div id="ready-banner" class="kinetic-tag lime" style="font-size:58px;padding:18px 54px;margin-top:8px;z-index:6;">
            READY TO PLAY? LET'S BRAWL!
          </div>
        </div>
      `;

      renderShirt(
        document.getElementById("outro-champ-shirt"),
        { bg: "#4E2A68", baseId: null, s: SCRATCH_STROKES, sloganText: "FEAR THE TINY KAPPA" },
        { assetBase: "./assets" }
      );

      for (const [id, role, p] of [
        ["oc-des", "DESIGNER (+3)", DEMO_PLAYERS[0]],
        ["oc-art", "ARTIST (+1)", DEMO_PLAYERS[7]],
        ["oc-wri", "WRITER (+1)", DEMO_PLAYERS[3]],
      ]) {
        const el = document.getElementById(id);
        el.appendChild(renderAvatarMedallion(p, { assetBase: "./assets", size: 64 }));
        const info = document.createElement("div");
        info.innerHTML = `<div style="font-size:15px;font-weight:900;color:var(--sunburst-gold);letter-spacing:0.06em;">${role}</div><div style="font-size:26px;font-weight:900;">${p.name}</div>`;
        el.appendChild(info);
      }

      after(1900, () => {
        document.getElementById("ready-banner")?.classList.add("show");
        sfx.play("taskDone", { gain: 0.8 });
      });
    },
  },
];

// =========================================================================
// PLAYBACK & PRESENTER TIMELINE ENGINE
// =========================================================================
let currentIdx = 0;
let isPlaying = false;
let isPaused = false;
let manualMode = false;
let beatStartTime = 0;
let elapsedBeforePause = 0;
let tickInterval = null;

function buildDots() {
  beatDotsEl.innerHTML = "";
  BEATS.forEach((b, idx) => {
    const d = document.createElement("button");
    d.type = "button";
    d.className = "beat-dot";
    d.title = `${String(idx + 1).padStart(2, "0")}: ${b.title}`;
    d.onclick = () => goToBeat(idx, true);
    beatDotsEl.appendChild(d);
  });
}

function updateBarUi() {
  const b = BEATS[currentIdx];
  beatLabelEl.textContent = `${String(currentIdx + 1).padStart(2, "0")} / ${BEATS.length} · ${b.title}${manualMode ? " (MANUAL HOLD)" : ""}`;
  btnPlay.textContent = isPlaying && !isPaused ? "PAUSE" : "PLAY";
  btnMode.textContent = manualMode ? "MANUAL" : "AUTO";
  btnMode.classList.toggle("manual", manualMode);
  btnMute.textContent = sfx.muted ? "MUTE" : "SFX";

  beatDotsEl.querySelectorAll(".beat-dot").forEach((el, idx) => {
    el.classList.toggle("active", idx === currentIdx);
    el.classList.toggle("done", idx < currentIdx);
  });
}

// Leaving the title card: tear the shirt first, show the next beat once the halves are off screen.
const RIP_MS = 1150;
let ripTimer = null;
function goToBeat(idx, withWipe = true) {
  idx = Math.max(0, Math.min(BEATS.length - 1, idx));
  if (ripTimer) return; // tear in progress: ignore extra presses and the auto-advance tick
  if (BEATS[currentIdx]?.id === "title" && idx !== currentIdx && ripTitleShirt()) {
    clearInterval(tickInterval);
    ripTimer = setTimeout(() => {
      ripTimer = null;
      showBeat(idx, false);
    }, RIP_MS);
    return;
  }
  showBeat(idx, withWipe);
}

function showBeat(idx, withWipe) {
  currentIdx = idx;
  clearBeatWork();
  pendingPausedFns = [];
  sfx.stopAll();
  isPaused = false;
  elapsedBeforePause = 0;
  beatStartTime = performance.now();

  const b = BEATS[currentIdx];
  cloudBug.hidden = !b.showBug;
  if (withWipe) triggerWipe();
  b.render();
  updateBarUi();
  startProgressLoop();
}

function startProgressLoop() {
  clearInterval(tickInterval);
  tickInterval = setInterval(() => {
    const b = BEATS[currentIdx];
    if (!isPlaying || isPaused) return;
    const elapsed = elapsedBeforePause + (performance.now() - beatStartTime);
    const pct = Math.min(100, (elapsed / b.durationMs) * 100);
    beatProgressFill.style.width = `${pct}%`;

    if (elapsed >= b.durationMs) {
      if (manualMode || b.isHoldEnd) {
        // Hold cleanly on the final frame until presenter steps next!
        beatProgressFill.style.width = "100%";
        if (b.isHoldEnd) {
          isPlaying = false;
          updateBarUi();
        }
      } else if (currentIdx < BEATS.length - 1) {
        goToBeat(currentIdx + 1, true);
      }
    }
  }, 50);
}

function togglePlayPause() {
  if (!startOverlay.hidden) {
    startRun(false);
    return;
  }
  sfx.unlock();
  if (!isPlaying) {
    isPlaying = true;
    isPaused = false;
    beatStartTime = performance.now();
    if (currentIdx === BEATS.length - 1 && elapsedBeforePause >= BEATS[currentIdx].durationMs) {
      goToBeat(0, true);
      return;
    }
  } else if (!isPaused) {
    isPaused = true;
    elapsedBeforePause += performance.now() - beatStartTime;
  } else {
    isPaused = false;
    beatStartTime = performance.now();
    const fns = pendingPausedFns.splice(0);
    for (const fn of fns) fn();
  }
  updateBarUi();
}

function startRun(asManual) {
  sfx.unlock();
  startOverlay.hidden = true;
  manualMode = asManual;
  isPlaying = true;
  goToBeat(0, false);
}

// Button bindings
btnStartAuto.onclick = () => startRun(false);
btnStartManual.onclick = () => startRun(true);
btnPlay.onclick = togglePlayPause;
btnPrev.onclick = () => {
  sfx.unlock();
  startOverlay.hidden = true;
  isPlaying = true;
  goToBeat(currentIdx - 1, true);
};
btnNext.onclick = () => {
  sfx.unlock();
  startOverlay.hidden = true;
  isPlaying = true;
  goToBeat(currentIdx + 1, true);
};
btnReplay.onclick = () => {
  sfx.unlock();
  startOverlay.hidden = true;
  isPlaying = true;
  goToBeat(currentIdx, false);
};
btnMode.onclick = () => {
  manualMode = !manualMode;
  updateBarUi();
};
btnMute.onclick = () => {
  sfx.unlock();
  sfx.setMuted(!sfx.muted);
  updateBarUi();
};
btnHide.onclick = () => {
  presenterBar.classList.toggle("hidden-hud");
};
btnFs.onclick = () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
};

// Presenter Keyboard & Clicker Shortcuts
window.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    e.preventDefault();
    togglePlayPause();
  } else if (e.key === "ArrowRight" || e.key === "PageDown") {
    e.preventDefault();
    btnNext.click();
  } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
    e.preventDefault();
    btnPrev.click();
  } else if (e.key === "r" || e.key === "R") {
    btnReplay.click();
  } else if (e.key === "m" || e.key === "M") {
    btnMute.click();
  } else if (e.key === "h" || e.key === "H") {
    presenterBar.classList.toggle("hidden-hud");
  } else if (e.key === "f" || e.key === "F") {
    btnFs.click();
  }
});

// Expose clean hook for programmatic capture/testing
window.__tutorial = {
  goToBeat: (i) => {
    startOverlay.hidden = true;
    manualMode = true;
    isPlaying = true;
    goToBeat(i, false);
  },
  hideHud: (hide = true) => presenterBar.classList.toggle("hidden-hud", hide),
  count: BEATS.length,
};

(async function init() {
  buildDots();
  [assets] = await Promise.all([loadShirtAssets("./assets"), sfx.init()]);
  // Render Beat 0 cleanly behind start overlay so it looks alive immediately
  BEATS[0].render();
  updateBarUi();
})();
