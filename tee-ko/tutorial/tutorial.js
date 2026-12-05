import { loadShirtAssets, renderAvatarMedallion, renderShirt } from "./shared/shirt-renderer.mjs";
import { drawStrokesToCanvas } from "./shared/stroke-codec.mjs";
import { mountDojoFx } from "./shared/dojo-fx.mjs";
import { applyBg } from "./shared/bg-scenes.mjs";
import { TutorialSfx } from "./sfx.js";
import { showReal, hideReal, phoneWrap } from "./real-demo.js";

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

// Sample selfie shown wherever the tutorial demonstrates "you" / a selfie avatar.
const DEMO_SELFIE_DATA_URL = "./assets/selfie/demo-selfie.jpg";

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
// Beats 2-9: real /screen + /play pages (real-demo.js) in a TV and a phone, with numbered tags underneath
const phoneCam = (() => {
  phoneWrap.insertAdjacentHTML("beforeend", selfieCamHtml());
  return phoneWrap.querySelector(".phone-cam");
})();
function realScene({ kicker, kickerCls = "", title, tags }) {
  sceneRoot.innerHTML = `
    <div class="beat-header">
      <div class="beat-kicker ${kickerCls}">${kicker}</div>
      <h2 class="display-lg">${title}</h2>
    </div>
    <div class="real-stage">
      <div class="real-tv"><div class="real-label">BIG SCREEN</div><div class="real-slot" data-real="screen"></div></div>
      <div class="real-phone-col"><div class="real-label cyan">YOUR PHONE</div><div class="real-phone-bezel"><div class="real-slot" data-real="phone"></div></div></div>
    </div>
    <div class="real-tags">${tags.map(([id, text, cls]) => `<div id="${id}" class="kinetic-tag ${cls}">${text}</div>`).join("")}</div>`;
  return showReal(sceneRoot, after);
}
// Stage 1 big screen while players draw: the READY bar fills and finished shirts pop in (fraction k0 -> k1)
function s1Progress(R, k0, k1, t0, ms, steps = 8) {
  const endsAt = Date.now() + 45000;
  for (let i = 0; i <= steps; i++) {
    const k = k0 + ((k1 - k0) * i) / steps;
    after(t0 + (ms * i) / steps, () => R.sendScreen("s1CreateLate", (d) => {
      const n = Math.round(d.stage1.submittedCount * k);
      d.stage1.submittedCount = n;
      d.stage1.spotlightShirts = d.stage1.spotlightShirts.slice(0, n);
      d.endsAtMs = endsAt;
      return d;
    }));
  }
}
function tagOn(id, sound = "sloganOn") {
  document.getElementById(id)?.classList.add("show");
  sfx.play(sound, { gain: 0.75 });
}

// Schedules the camera sequence from t0 (ms into the beat); returns when the avatar is shown.
function runSelfieCam(cam, t0) {
  after(t0, () => {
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

// Leaving the title card: the TEE shirt becomes the same 4-piece katana-sliced shirt as a battle K.O.
// (assets/shirts/shirtSliced*.svg), one cut at a time; then the pieces fly off and the next beat shows.
// Shirt units: the intact and sliced SVGs share one coordinate space; these are their viewBoxes.
const INTACT_VB = [-191.9, -191, 418.05, 390.2];
const SLICED_VB = [-197.1, -174.4, 446.45, 402.2];
// Each cut: when, the blade line (shirt units), what is still whole afterwards (clip polygon, shirt units)
const CUTS = [
  { at: 0, line: [[-60, -205], [160, 40]], whole: [[-192, -191], [-40, -191], [140, 20], [226, 20], [226, 199], [-192, 199]] },
  { at: 380, line: [[-215, 20], [250, 20]], whole: [[-192, 20], [226, 20], [226, 199], [-192, 199]] },
  { at: 760, line: [[-215, -5], [175, 218]], whole: null },
];
// Pieces of the sliced asset: the cut that frees it, its clip (% of the sliced SVG box),
// how far the cut pushed it from where it sat on the intact shirt, and where it flies (units, deg)
const PIECES = [
  { cut: 1, clip: "0 0, 37.4% 0, 77.7% 47.1%, 77.7% 48.8%, 0 48.8%", d: [-10, -12], fly: [-620, -260, -40] },
  { cut: 0, clip: "37.4% 0, 100% 0, 100% 55.8%, 77.7% 55.8%, 77.7% 47.1%", d: [26, 0], fly: [640, -300, 46] },
  { cut: 2, clip: "0 48.8%, 77.7% 48.8%, 77.7% 100%, 0 50.7%", d: [6, 8], fly: [560, 420, 28] },
  { cut: 2, clip: "0 50.7%, 77.7% 100%, 0 100%", d: [-8, 45], fly: [-560, 460, -34], noText: true },
];
const FLY_AT = 1150;
const RIP_MS = FLY_AT + 600;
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
  const w = shirt.offsetWidth;
  const h = shirt.offsetHeight;
  const u = w / INTACT_VB[2]; // px per shirt unit
  const px = ([x, y]) => [(x - INTACT_VB[0]) * u, (y - INTACT_VB[1]) * u];
  const poly = (pts) => `polygon(${pts.map((p) => px(p).map((v) => `${v}px`).join(" ")).join(", ")})`;

  const layer = document.createElement("div");
  layer.className = "scene-root rip-layer";
  layer.style.transform = sceneRoot.style.transform;
  // The rig takes the emblem's place and tilt; everything inside is in unrotated shirt pixels
  const rig = document.createElement("div");
  rig.className = "cut-rig";
  Object.assign(rig.style, { left: `${cx - w / 2}px`, top: `${cy - h / 2}px`, width: `${w}px`, height: `${h}px` });
  rig.style.transform = getComputedStyle(shirt).transform.replace("none", "");
  layer.appendChild(rig);

  const whole = shirt.cloneNode(true);
  whole.removeAttribute("id");
  whole.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  whole.classList.add("cut-whole");
  rig.appendChild(whole);

  const tee = shirt.querySelector(".hero-shirt-tee");
  const pieces = PIECES.map((pc) => {
    const el = document.createElement("div");
    el.className = "cut-piece";
    Object.assign(el.style, {
      left: `${(SLICED_VB[0] - INTACT_VB[0]) * u}px`,
      top: `${(SLICED_VB[1] - INTACT_VB[1]) * u}px`,
      width: `${SLICED_VB[2] * u}px`,
      height: `${SLICED_VB[3] * u}px`,
      clipPath: `polygon(${pc.clip})`,
      visibility: "hidden",
    });
    const fabric = document.createElement("div");
    el.appendChild(fabric);
    renderShirt(fabric, { bg: "#0B1220", s: [] }, { assetBase: "./assets", showSlogan: false, showShadow: false, sliced: true });
    // The TEE lettering rides on its piece: placed where it sat on the intact shirt, plus the piece's push
    const text = document.createElement("div");
    text.className = "cut-text";
    Object.assign(text.style, {
      left: `${(INTACT_VB[0] - SLICED_VB[0] + pc.d[0]) * u}px`,
      top: `${(INTACT_VB[1] - SLICED_VB[1] + pc.d[1]) * u}px`,
      width: `${w}px`,
      height: `${h}px`,
    });
    if (tee && !pc.noText) text.appendChild(tee.cloneNode(true));
    el.appendChild(text);
    rig.appendChild(el);
    return el;
  });

  CUTS.forEach((cut, i) => {
    const [[x1, y1], [x2, y2]] = cut.line.map(px);
    const L = Math.hypot(x2 - x1, y2 - y1);
    const blade = document.createElement("div");
    blade.className = "katana-slash cut-blade";
    Object.assign(blade.style, { left: `${x1}px`, top: `${y1 - 9}px`, width: `${L}px` });
    const rot = `rotate(${Math.atan2(y2 - y1, x2 - x1)}rad)`;
    blade.animate(
      [
        { transform: `${rot} scaleX(0)`, opacity: 1 },
        { transform: `${rot} scaleX(1.05)`, opacity: 1, offset: 0.45 },
        { transform: `${rot} scaleX(1)`, opacity: 0 },
      ],
      { duration: 480, delay: cut.at, fill: "both", easing: "cubic-bezier(0.16, 1, 0.3, 1)" }
    );
    rig.appendChild(blade);
    setTimeout(() => {
      // The blade has crossed: the freed pieces swap in for the intact shirt and spring to their K.O. spots
      if (cut.whole) whole.style.clipPath = poly(cut.whole);
      else whole.style.visibility = "hidden";
      PIECES.forEach((pc, j) => {
        if (pc.cut !== i) return;
        const el = pieces[j];
        el.style.visibility = "visible";
        el.animate(
          [{ transform: `translate(${-pc.d[0] * u}px, ${-pc.d[1] * u}px)` }, { transform: "translate(0, 0)" }],
          { duration: 260, easing: "cubic-bezier(0.22, 1.4, 0.36, 1)" }
        );
      });
      sfx.play("shirtSlice", { gain: 0.9 });
      triggerFlashAndShake();
    }, cut.at + 90);
  });

  // Plain timers: the tear runs to the end even if the tutorial is paused, like the beat switch it leads to
  setTimeout(() => {
    PIECES.forEach((pc, j) =>
      pieces[j].animate(
        [{ transform: "none" }, { transform: `translate(${pc.fly[0] * u}px, ${pc.fly[1] * u}px) rotate(${pc.fly[2]}deg)` }],
        { duration: RIP_MS - FLY_AT, easing: "cubic-bezier(0.4, 0, 0.9, 0.45)", fill: "forwards" }
      )
    );
  }, FLY_AT);

  sceneRoot.after(layer);
  shirt.style.visibility = "hidden";
  setTimeout(() => layer.remove(), RIP_MS + 200);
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
  // BEATS 2-9 run the REAL game pages (real-demo.js): /screen and /play driven by recorded game states
  // -----------------------------------------------------------------------
  {
    id: "lobby-join",
    title: "LOBBY · QR & ROOM CODE",
    durationMs: 9200,
    showBug: false,
    render() {
      setBg("./assets/backgrounds/lobby.webp", "scrim");
      sfx.play("frameWipeOn", { gain: 0.75 });
      const R = realScene({
        kicker: "STEP 1 · JOIN ON YOUR PHONE", kickerCls: "gold", title: "SCAN THE QR OR ENTER THE CODE",
        tags: [["tag-qr", "1. SCAN THE QR", ""], ["tag-code", "2. TYPE CODE + NAME", "cyan"], ["tag-joined", "3. YOU'RE ON THE BIG SCREEN!", "lime"]],
      });
      const noAlex = (d) => { d.lobbyPlayers = d.lobbyPlayers.filter((p) => p.name !== "ALEX"); d.totalPlayers--; d.activeCount--; return d; };
      R.resetPhone();
      R.sendScreen("lobby", noAlex);
      after(700, () => { tagOn("tag-qr", "artOn"); R.highlight(R.screen, ".qr-white"); });
      after(2300, () => { tagOn("tag-code"); R.highlight(R.screen, ".room-code-big"); });
      after(2600, async () => R.typeInto("#room-input", (await R.data).screen.lobby.roomCode, after));
      after(3500, () => R.typeInto("#name-input", "ALEX", after));
      after(4500, () => { R.highlight(R.screen); R.tap('#join-form button[type="submit"], #join-form .btn', false); });
      after(4800, () => {
        R.sendPhone("lobbyKappa", (d) => { d.player.avatarId = "kappa"; return d; });
        R.sendScreen("lobby", (d) => { d.lobbyPlayers[0] = { ...d.lobbyPlayers[0], avatarHash: null }; return d; });
        tagOn("tag-joined", "taskDone");
      });
      after(5300, () => R.highlight(R.screen, ".lobby-grid > :first-child, .crowd-wall > :first-child"));
    },
  },

  {
    id: "avatar-selfie",
    title: "LOBBY · YOKAI & SELFIE",
    durationMs: 9400,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/lobby.webp", "scrim");
      sfx.play("frameWipeOn", { gain: 0.7 });
      const R = realScene({
        kicker: "CUSTOMIZE YOUR FIGHTER", title: "PICK A YOKAI OR SNAP A SELFIE!",
        tags: [["tag-yokai", "16 YOKAI FIGHTERS", ""], ["tag-selfie", "OR TAKE A SELFIE!", "cyan"], ["tag-live", "SHOWS UP ON THE BIG SCREEN", "lime"]],
      });
      const alexAs = (avatarId, hash) => (d) => { d.lobbyPlayers[0] = { ...d.lobbyPlayers[0], avatarId, avatarHash: hash }; return d; };
      R.sendPhone("lobbyKappa", (d) => { d.player.avatarId = "kappa"; return d; });
      R.sendScreen("lobby", alexAs("kappa", null));
      after(600, () => { tagOn("tag-yokai", "artOn"); R.highlight(R.phone, ".avatar-grid"); });
      ["cat", "fire", "kappa"].forEach((id, i) => {
        after(1300 + i * 650, () => {
          R.tap(`.avatar-tile[data-char="${id}"]`, false);
          R.sendPhone("lobbyKappa", (d) => { d.player.avatarId = id; return d; });
          R.sendScreen("lobby", alexAs(id, null));
        });
      });
      after(3500, () => { R.highlight(R.phone); R.tap('[data-ltab="selfie"]'); tagOn("tag-selfie"); });
      after(4300, () => R.tap("#btn-take-selfie", false));
      const done = runSelfieCam(phoneCam, 4500);
      after(done + 900, () => {
        phoneCam.classList.remove("on", "shot", "avatar");
        R.sendPhone("lobbySelfie");
        R.sendScreen("lobby");
        tagOn("tag-live", "taskDone");
      });
      after(done + 1300, () => R.highlight(R.screen, ".lobby-grid > :first-child, .crowd-wall > :first-child"));
    },
  },

  {
    id: "stage1-groups",
    title: "STAGE 1 · GROUPS OF 2–6",
    durationMs: 6400,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/intro-island.webp", "scrim");
      sfx.play("gong", { gain: 0.7 });
      const R = realScene({
        kicker: "STAGE 1 · MORE THAN 32 PLAYERS", kickerCls: "gold", title: "EVERYONE SPLITS INTO GROUPS OF 2–6!",
        tags: [["tag-gt32", "> 32 PLAYERS", "crimson"], ["tag-g26", "GROUPS OF 2–6", ""], ["tag-gwin", "WINNERS ADVANCE!", "lime"]],
      });
      R.sendScreen("s1Intro");
      R.sendPhone("s1Intro");
      after(700, () => tagOn("tag-gt32", "artOn"));
      after(1800, () => tagOn("tag-g26"));
      after(2900, () => tagOn("tag-gwin", "taskDone"));
    },
  },

  {
    id: "stage1-draw",
    title: "STAGE 1 · REMIX TEMPLATE",
    durationMs: 8200,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/biome-sakura.webp", "scrim");
      sfx.play("frameWipeOn", { gain: 0.7 });
      const R = realScene({
        kicker: "STAGE 1 · FAST REMIX", title: "DRAW ON TOP OF A BASE IMAGE!",
        tags: [["tag-tpl", "1. PICK A BASE IMAGE", ""], ["tag-brush", "2. DRAW OVER IT!", "cyan"]],
      });
      s1Progress(R, 0, 0.45, 0, 7000);
      R.sendPhone("s1Create");
      after(700, () => { tagOn("tag-tpl", "artOn"); R.highlight(R.phone, "#s1-tpl-strip"); });
      after(1500, () => R.tap("#s1-tpl-strip > :nth-child(2)"));
      after(2300, () => R.tap("#s1-tpl-strip > :nth-child(1)"));
      after(3000, () => { R.highlight(R.phone); tagOn("tag-brush"); R.drawOn("#draw-stage canvas", REMIX_STROKES, after, 3400); });
    },
  },

  {
    id: "stage1-slogan",
    title: "STAGE 1 · PICK SLOGAN",
    durationMs: 7200,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/biome-sakura.webp", "scrim");
      sfx.play("frameWipeOn", { gain: 0.7 });
      const R = realScene({
        kicker: "STAGE 1 · INSTANT ASSEMBLY", kickerCls: "gold", title: "PAIR A PRE-FILLED SLOGAN &amp; SUBMIT!",
        tags: [["tag-pick-sl", "1. TAP A SLOGAN", ""], ["tag-lock-s1", "2. SHIRT READY! ✓", "lime"]],
      });
      s1Progress(R, 0.45, 0.95, 0, 4000);
      R.sendPhone("s1Create");
      after(150, () => R.drawOn("#draw-stage canvas", REMIX_STROKES, after, 350));
      after(700, () => R.tap("#btn-s1-next"));
      after(2100, () => { tagOn("tag-pick-sl", "artOn"); R.highlight(R.phone, "#s1-slogans"); });
      after(2900, () => R.tap("#s1-slogans > :nth-child(2)"));
      after(3900, () => { R.highlight(R.phone); R.tap("#btn-s1-submit", false); });
      after(4200, () => { R.sendPhone("s1Created"); R.sendScreen("s1CreateLate"); tagOn("tag-lock-s1", "taskDone"); });
      after(4600, () => R.highlight(R.screen, ".progress-bar-wrap"));
    },
  },

  {
    id: "stage1-crossvote",
    title: "STAGE 1 · CROSS-GROUP VOTE",
    durationMs: 8200,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/biome-swamp.webp", "scrim");
      sfx.play("frameWipeOn", { gain: 0.7 });
      const R = realScene({
        kicker: "STAGE 1 · ZERO SELF-VOTING", kickerCls: "lime", title: "YOUR SHIRTS GO TO ANOTHER GROUP TO VOTE!",
        tags: [["tag-noself", "NO SELF-VOTING!", "crimson"], ["tag-sent", "VOTE ANOTHER GROUP", "cyan"], ["tag-adv", "TOP SHIRT ADVANCES!", "lime"]],
      });
      R.sendScreen("s1Voting");
      R.sendPhone("s1Voting");
      after(700, () => { tagOn("tag-noself", "artOn"); tagOn("tag-sent"); R.highlight(R.phone, "#s1-vote-grid"); });
      after(2400, () => { R.highlight(R.phone); R.tap("#s1-vote-grid > :nth-child(2)", false); });
      after(2650, () => { R.sendPhone("s1Voting", (d) => { d.ballot.votedShirtId = d.ballot.entries[1]?.id; return d; }); sfx.play("votePop", { gain: 0.8 }); });
      after(4400, () => { R.sendScreen("s1Results"); R.sendPhone("s1Results"); tagOn("tag-adv", "taskDone"); });
    },
  },

  {
    id: "stage2-unlock",
    title: "STAGE 2 · < 32 FINALS",
    durationMs: 12400,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/biome-snow.webp", "scrim");
      sfx.play("gong", { gain: 0.8 });
      const R = realScene({
        kicker: "CHAPTER TWO · BELOW 32 PLAYERS!", kickerCls: "crimson", title: "BIG-SCREEN FINALS UNLOCKED!",
        tags: [["tag-ul-draw", "1. DRAW ANYTHING", "cyan"], ["tag-ul-sl", "2. WRITE SLOGANS", ""], ["tag-ul-mix", "3. MIX A SHIRT", "lime"]],
      });
      R.sendScreen("s2Intro");
      R.sendPhone("s2Intro");
      after(1800, () => { R.sendScreen("s2Draw"); R.sendPhone("s2Draw"); tagOn("tag-ul-draw", "artOn"); });
      after(2600, () => R.drawOn("#draw-stage canvas", SCRATCH_STROKES, after, 2600));
      after(5600, () => { R.sendScreen("s2Slogans"); R.sendPhone("s2Slogans"); tagOn("tag-ul-sl"); });
      after(6200, () => R.typeInto("#sl-input", "I CAME, I SAW, I NAPPED", after));
      after(8100, () => R.tap("#btn-sl-send", false));
      after(8700, () => { R.sendScreen("s2Assemble"); R.sendPhone("s2Assemble"); tagOn("tag-ul-mix"); });
      after(9800, () => R.tap("#btn-as-lock", false));
      after(10100, () => { R.sendPhone("s2AssembleDone"); R.sendScreen("s2AssembleLate"); sfx.play("taskDone", { gain: 0.8 }); });
    },
  },

  {
    id: "stage2-battle",
    title: "STAGE 2 · T-SHIRT BATTLE",
    durationMs: 10400,
    showBug: true,
    render() {
      setBg("./assets/backgrounds/arena-r1.webp", "arena-scrim");
      sfx.play("frameWipeOn", { gain: 0.75 });
      const R = realScene({
        kicker: "THE GAUNTLET · HEAD-TO-HEAD", kickerCls: "crimson", title: "TWO SHIRTS ENTER, ONE SURVIVES!",
        tags: [["tag-bat-vote", "1. EVERYONE VOTES LIVE", ""], ["tag-bat-ko", "2. WINNER STAYS ON!", "lime"]],
      });
      R.sendScreen("battleIntro");
      R.sendPhone("battleIntro");
      after(2000, () => { R.sendScreen("battleVote"); R.sendPhone("battleVote"); tagOn("tag-bat-vote", "artOn"); });
      after(3200, async () => R.tap(`#s2-vote-grid > :nth-child(${(await R.data).phone.battleVoted.battle.votedSide === "left" ? 1 : 2})`, false));
      after(3450, () => { R.sendPhone("battleVoted"); sfx.play("votePop", { gain: 0.85 }); });
      R.data.then((D) => D.ticks.forEach((t, i) => after(3600 + i * 600, () => R.sendScreen("battleVote", () => ({ ...t, endsAtMs: Date.now() + 20000 })))));
      after(7000, () => { R.sendScreen("battleResult"); R.sendPhone("battleResult"); tagOn("tag-bat-ko", "taskDone"); });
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

// Leaving the title card: cut the shirt first, show the next beat once the pieces are off screen.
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
  hideReal();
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
