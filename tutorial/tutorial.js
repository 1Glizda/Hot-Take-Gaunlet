/**
 * BRACKETEERING — 150-Player Animated 1080p Presenter Tutorial
 * - Zero voiceover (snappy original Jackbox Bracketeering SFX + Web Audio fallback)
 * - Deliberate 4.5–6.5s presenter beats with Auto & Manual Step modes
 * - Clean ?record=1 mode for 1080p MP4/WebM screen capture
 */

const PARAMS = new URLSearchParams(location.search);
const RECORD_MODE = PARAMS.get('record') === '1';
const EMBEDDED_MODE = PARAMS.get('embedded') === '1';
const INITIAL_BEAT = Math.max(0, Math.min(9, (Number(PARAMS.get('beat')) || 1) - 1));

const BEATS = [
  { id: 1, label: '01 / 10 · INTRO', durationMs: 4800, warp: true },
  { id: 2, label: '02 / 10 · JOIN LOBBY', durationMs: 5600, warp: true },
  { id: 3, label: '03 / 10 · AVATAR & SELFIE', durationMs: 5800, warp: false },
  { id: 4, label: '04 / 10 · STAGE 1 PODS', durationMs: 5600, warp: true },
  { id: 5, label: '05 / 10 · WRITE & HINT', durationMs: 6000, warp: false },
  { id: 6, label: '06 / 10 · CROSS-BRACKET VOTE', durationMs: 6000, warp: false },
  { id: 7, label: '07 / 10 · STAGE 2 FINALS', durationMs: 5800, warp: true },
  { id: 8, label: '08 / 10 · BLIND TWIST', durationMs: 6200, warp: false },
  { id: 9, label: '09 / 10 · VOTE SURGE', durationMs: 6600, warp: false },
  { id: 10, label: '10 / 10 · READY TO PLAY', durationMs: 0, warp: true }, // Holds cleanly on READY TO PLAY
];

// Original Jackbox Bracketeering SFX ONLY (Zero VO / Zero spoken narration)
const SFX_URLS = {
  grid: ['../assets/audio/media/205686.ogg'],
  starburst: ['../assets/audio/media/201410.ogg'],
  join: ['../assets/audio/media/189384.ogg', '../assets/audio/media/189385.ogg', '../assets/audio/media/189386.ogg'],
  matchup: ['../assets/audio/media/189379.ogg'],
  clash: ['../assets/audio/media/204955.ogg'],
  blind: ['../assets/audio/media/204954.ogg'],
  vote: ['../assets/audio/media/196268.ogg', '../assets/audio/media/196269.ogg', '../assets/audio/media/196270.ogg'],
  win: ['../assets/audio/media/189377.ogg', '../assets/audio/media/203526.ogg'],
  final: ['../assets/audio/media/189380.ogg'],
  coin: ['../assets/audio/media/206729.ogg'],
  slam: ['../assets/audio/media/205680.ogg'],
};

class SfxEngine {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.cache = new Map();
  }

  ensureCtx() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  async play(key) {
    if (!this.enabled) return;
    this.ensureCtx();
    const list = SFX_URLS[key];
    if (list && list.length) {
      const url = list[Math.floor(Math.random() * list.length)];
      try {
        if (this.ctx && location.protocol.startsWith('http')) {
          let buf = this.cache.get(url);
          if (!buf) {
            const res = await fetch(url);
            if (res.ok) {
              buf = await this.ctx.decodeAudioData(await res.arrayBuffer());
              this.cache.set(url, buf);
            }
          }
          if (buf) {
            const src = this.ctx.createBufferSource();
            const g = this.ctx.createGain();
            g.gain.value = 0.65;
            src.buffer = buf;
            src.connect(g).connect(this.ctx.destination);
            src.start();
            return;
          }
        } else {
          const el = new Audio(url);
          el.volume = 0.65;
          await el.play();
          return;
        }
      } catch {
        // Fall through to crisp Web Audio synth fallback
      }
    }
    this.synthFallback(key);
  }

  synthFallback(key) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const freqs = {
      join: [440, 660],
      vote: [320, 520],
      clash: [140, 70],
      blind: [620, 220],
      win: [523, 784],
      final: [523, 1046],
      coin: [987, 1318],
      slam: [180, 65],
      grid: [220, 440],
      starburst: [300, 900],
      matchup: [360, 540],
    }[key] || [420, 620];
    osc.type = key === 'clash' || key === 'slam' ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(freqs[0], t);
    osc.frequency.exponentialRampToValueAtTime(freqs[1], t + 0.16);
    g.gain.setValueAtTime(0.18, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.24);
  }
}

const sfx = new SfxEngine();

/* ==================== 1920x1080 STAGE SCALER ==================== */
const stageEl = document.getElementById('stage');
function fitStage() {
  const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  stageEl.style.transform = `scale(${scale})`;
}
window.addEventListener('resize', fitStage);
fitStage();

/* ==================== SYNTHWAVE PERSPECTIVE GRID + STARFIELD ==================== */
(function startArenaCanvas() {
  const canvas = document.getElementById('arena-canvas');
  const ctx = canvas.getContext('2d');
  const W = 1920;
  const H = 1080;
  const HORIZON = 770;

  const stars = Array.from({ length: 130 }, () => ({
    x: Math.random() * W,
    y: Math.random() * (HORIZON - 10),
    r: 0.8 + Math.random() * 2.1,
    p: Math.random() * Math.PI * 2,
    sp: 0.015 + Math.random() * 0.03,
  }));

  let gridOffset = 0;

  function draw() {
    ctx.clearRect(0, 0, W, H);

    // Subtle twinkling stars above horizon
    for (const s of stars) {
      s.p += s.sp;
      const a = 0.28 + 0.55 * (0.5 + 0.5 * Math.sin(s.p));
      ctx.fillStyle = `rgba(215, 240, 255, ${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Horizon pink/magenta synthwave glow band (matches original tutorial!)
    const horizGrad = ctx.createLinearGradient(0, HORIZON - 46, 0, H);
    horizGrad.addColorStop(0, 'rgba(223, 79, 167, 0)');
    horizGrad.addColorStop(0.18, 'rgba(223, 79, 167, 0.26)');
    horizGrad.addColorStop(0.24, 'rgba(18, 4, 42, 0.72)');
    horizGrad.addColorStop(1, 'rgba(8, 2, 24, 0.94)');
    ctx.fillStyle = horizGrad;
    ctx.fillRect(0, HORIZON - 46, W, H - (HORIZON - 46));

    // Perspective pink neon floor grid
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HORIZON, W, H - HORIZON);
    ctx.clip();

    gridOffset = (gridOffset + 0.014) % 1;
    ctx.strokeStyle = 'rgba(255, 46, 151, 0.68)';
    ctx.lineWidth = 2.4;

    // Horizontal receding grid lines
    const rows = 11;
    for (let i = 0; i < rows; i++) {
      const t = (i + gridOffset) / rows;
      const y = HORIZON + Math.pow(t, 2.05) * (H - HORIZON + 20);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // Radiating perspective columns
    const cols = 18;
    const cx = W / 2;
    for (let i = -cols; i <= cols; i++) {
      const xTop = cx + i * 74;
      const xBot = cx + i * 260;
      ctx.beginPath();
      ctx.moveTo(xTop, HORIZON);
      ctx.lineTo(xBot, H + 10);
      ctx.stroke();
    }

    // Bright horizon line
    ctx.strokeStyle = 'rgba(255, 96, 188, 0.95)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, HORIZON + 1);
    ctx.lineTo(W, HORIZON + 1);
    ctx.stroke();
    ctx.restore();

    requestAnimationFrame(draw);
  }
  draw();
})();

/* ==================== SEQUENCER & SUB-BEAT CHOREOGRAPHY ==================== */
let currentIdx = INITIAL_BEAT;
let autoMode = !PARAMS.has('manual');
let isPlaying = true;
let beatStartTs = performance.now();
let beatTimers = [];
let dockHideTimer = null;
let warpFrame = 0;
let boltFrame = 0;

const elBugChapter = document.getElementById('bug-chapter');
const elBugMode = document.getElementById('bug-mode-badge');
const elWarp = document.getElementById('warp-overlay');
const elWarpSprite = document.getElementById('warp-sprite');
const elDock = document.getElementById('presenter-dock');
const elDots = document.getElementById('beat-dots');
const elDwell = document.getElementById('dwell-fill');
const btnPrev = document.getElementById('btn-prev');
const btnPlay = document.getElementById('btn-play');
const btnNext = document.getElementById('btn-next');
const btnMode = document.getElementById('btn-mode');
const btnSfx = document.getElementById('btn-sfx');
const btnFs = document.getElementById('btn-fs');
const btnHide = document.getElementById('btn-hide');

// Build beat quick-jump dots
BEATS.forEach((b, i) => {
  const d = document.createElement('button');
  d.type = 'button';
  d.className = 'beat-dot';
  d.textContent = String(b.id).padStart(2, '0');
  d.title = b.label;
  d.addEventListener('click', () => goToBeat(i));
  elDots.appendChild(d);
});

function clearBeatTimers() {
  for (const id of beatTimers) clearTimeout(id);
  beatTimers = [];
}

function schedule(ms, fn) {
  const id = setTimeout(fn, ms);
  beatTimers.push(id);
}

function triggerWarp() {
  warpFrame = (warpFrame + 1) % 4;
  elWarpSprite.src = `../assets/sprites/ui/warp_${warpFrame}.webp`;
  elWarp.classList.remove('hidden', 'active');
  void elWarp.offsetWidth;
  elWarp.classList.add('active');
  schedule(580, () => elWarp.classList.add('hidden'));
}

function runBeatChoreography(beatNum) {
  // BEAT 1: Cold open
  if (beatNum === 1) {
    sfx.play('grid');
    schedule(180, () => sfx.play('starburst'));
    return;
  }

  // BEAT 2: Join lobby + phone press + tile pops in
  if (beatNum === 2) {
    const cnt = document.getElementById('b2-count');
    const tile = document.getElementById('b2-new-tile');
    const phBtn = document.getElementById('b2-ph-btn');
    cnt.textContent = '141 / 150';
    tile.classList.remove('joined');
    phBtn.classList.remove('pressed');
    sfx.play('matchup');

    schedule(1700, () => phBtn.classList.add('pressed'));
    schedule(1950, () => {
      phBtn.classList.remove('pressed');
      tile.classList.add('joined');
      cnt.textContent = '142 / 150';
      sfx.play('join');
    });
    return;
  }

  // BEAT 3: Character cycle -> Selfie camera flash -> Live big-screen sync
  if (beatNum === 3) {
    const bots = [
      { idx: 0, img: '../assets/sprites/avatars/avatar_1_sq.webp', cap: 'BOT #02 · PLASMA DUCK' },
      { idx: 1, img: '../assets/sprites/avatars/avatar_4_sq.webp', cap: 'BOT #05 · ORBIT IMP' },
      { idx: 2, img: '../assets/sprites/avatars/avatar_9_sq.webp', cap: 'BOT #10 · JELLY DRONE' },
    ];
    const ring = document.getElementById('b3-ring');
    const botImg = document.getElementById('b3-bot-img');
    const selfieSvg = document.getElementById('b3-selfie-svg');
    const flash = document.getElementById('b3-flash');
    const cap = document.getElementById('b3-caption');
    const selfieRing = document.getElementById('b3-selfie-ring');
    const selfieBtn = document.getElementById('b3-selfie-btn');
    const step1 = document.getElementById('b3-step-1');
    const step2 = document.getElementById('b3-step-2');
    const syncAv = document.getElementById('b3-sync-av');
    const syncBot = document.getElementById('b3-sync-bot');
    const syncSelfie = document.getElementById('b3-sync-selfie');
    const syncStatus = document.getElementById('b3-sync-status');
    const chips = [...document.querySelectorAll('.b3-chip')];

    const applyBot = (b) => {
      ring.classList.remove('selfie-mode');
      botImg.src = b.img;
      botImg.classList.remove('hidden');
      selfieSvg.classList.add('hidden');
      cap.textContent = b.cap;
      syncAv.classList.remove('selfie');
      syncBot.src = b.img;
      syncBot.classList.remove('hidden');
      syncSelfie.classList.add('hidden');
      syncStatus.textContent = b.cap;
      chips.forEach((c, i) => c.classList.toggle('active', i === b.idx));
    };

    selfieRing.classList.add('hidden');
    selfieBtn.classList.remove('pressed');
    step1.classList.add('active');
    step2.classList.remove('active');
    applyBot(bots[0]);

    schedule(850, () => { applyBot(bots[1]); sfx.play('join'); });
    schedule(1650, () => { applyBot(bots[2]); sfx.play('join'); });
    schedule(2450, () => {
      step1.classList.remove('active');
      step2.classList.add('active');
      selfieRing.classList.remove('hidden');
      selfieBtn.classList.add('pressed');
    });
    schedule(2800, () => {
      selfieBtn.classList.remove('pressed');
      flash.classList.remove('snap');
      void flash.offsetWidth;
      flash.classList.add('snap');
      ring.classList.add('selfie-mode');
      botImg.classList.add('hidden');
      selfieSvg.classList.remove('hidden');
      cap.textContent = 'CUSTOM SELFIE AVATAR';
      syncAv.classList.add('selfie');
      syncBot.classList.add('hidden');
      syncSelfie.classList.remove('hidden');
      syncStatus.textContent = 'LIVE SELFIE SYNCED ✓';
      chips.forEach((c) => c.classList.remove('active'));
      sfx.play('coin');
    });
    return;
  }

  // BEAT 4: Stage 1 parallel groups
  if (beatNum === 4) {
    sfx.play('grid');
    schedule(300, () => sfx.play('join'));
    return;
  }

  // BEAT 5: Phone hint peek + typing + submit -> pod fills to 5/5
  if (beatNum === 5) {
    const hintBox = document.getElementById('b5-hint-reveal');
    const hintPill = document.getElementById('b5-hint-pill');
    const typed = document.getElementById('b5-typed');
    const subBtn = document.getElementById('b5-submit-btn');
    const cnt = document.getElementById('b5-pod-cnt');
    const fill = document.getElementById('b5-bar-fill');
    const done = document.getElementById('b5-pod-done');

    hintBox.classList.add('hidden');
    hintPill.textContent = '💡 VEZI INDICIU';
    typed.textContent = '';
    subBtn.classList.remove('pressed');
    cnt.textContent = '4 / 5 IN';
    fill.style.width = '80%';
    fill.classList.remove('done');
    done.textContent = 'WAITING ON 1 PLAYER…';
    done.classList.remove('done');

    // Peek at hint
    schedule(900, () => {
      hintBox.classList.remove('hidden');
      hintPill.textContent = '🙈 ASCUNDE INDICIUL';
      sfx.play('vote');
    });

    // Type funny Romanian answer
    const answer = 'URSULEȚ CU PROTEZĂ';
    for (let i = 1; i <= answer.length; i++) {
      schedule(1550 + i * 75, () => {
        typed.textContent = answer.slice(0, i);
      });
    }

    // Submit!
    schedule(3300, () => subBtn.classList.add('pressed'));
    schedule(3550, () => {
      subBtn.classList.remove('pressed');
      cnt.textContent = '5 / 5 COMPLETE ✓';
      fill.style.width = '100%';
      fill.classList.add('done');
      done.textContent = 'POD A LOCKED IN — READY FOR VOTING!';
      done.classList.add('done');
      sfx.play('join');
    });
    return;
  }

  // BEAT 6: Cross-bracket voting
  if (beatNum === 6) {
    const opt1 = document.getElementById('b6-opt-1');
    opt1.classList.remove('voted');
    sfx.play('matchup');
    schedule(2100, () => {
      opt1.classList.add('voted');
      sfx.play('vote');
    });
    return;
  }

  // BEAT 7: Stage 2 transition (<32 finalists -> full big-screen bracket)
  if (beatNum === 7) {
    sfx.play('slam');
    schedule(350, () => sfx.play('starburst'));
    return;
  }

  // BEAT 8: Matchup clash + Blind-Bracket Twist reveal!
  if (beatNum === 8) {
    const pBar = document.getElementById('b8-prompt-bar');
    const rTag = document.getElementById('b8-round-tag');
    const pTxt = document.getElementById('b8-prompt-text');
    const veil = document.getElementById('b8-twist-veil');
    const call = document.getElementById('b8-twist-call');

    pBar.classList.remove('twisted');
    rTag.classList.remove('twist');
    rTag.textContent = 'QUARTERFINAL · HEAD-TO-HEAD';
    pTxt.textContent = 'Ce face o roșie la sală?';
    veil.classList.add('hidden');
    call.classList.add('hidden');
    sfx.play('clash');

    // Blind Twist slams in!
    schedule(2100, () => {
      veil.classList.remove('hidden');
      sfx.play('blind');
    });
    schedule(3300, () => {
      veil.classList.add('hidden');
      pBar.classList.add('twisted');
      rTag.classList.add('twist');
      rTag.textContent = 'BLIND BRACKET TWIST!!';
      pTxt.textContent = 'Ce face o roșie la sală… la prima întâlnire?';
      call.classList.remove('hidden');
      sfx.play('slam');
    });
    return;
  }

  // BEAT 9: Live vote surge -> Winner laser slam -> Advances up bracket!
  if (beatNum === 9) {
    const rig = document.getElementById('b9-rig');
    const bL = document.getElementById('b9-left');
    const bR = document.getElementById('b9-right');
    const pL = document.getElementById('b9-pct-l');
    const pR = document.getElementById('b9-pct-r');
    const laser = document.getElementById('b9-laser');
    const winBan = document.getElementById('b9-win-banner');
    const advCard = document.getElementById('b9-advance-card');
    const bolt = document.getElementById('b9-bolt');

    const setSplit = (leftPct) => {
      const rightPct = 100 - leftPct;
      bL.style.flexBasis = `${leftPct}%`;
      bR.style.flexBasis = `${rightPct}%`;
      pL.textContent = `${leftPct}%`;
      pR.textContent = `${rightPct}%`;
      const tilt = ((leftPct - 50) / 50) * 2.2;
      rig.style.transform = `rotate(${tilt.toFixed(2)}deg)`;
      boltFrame = (boltFrame + 1) % 4;
      bolt.src = `../assets/sprites/ui/bolt_${boltFrame}.webp`;
    };

    bL.classList.remove('winner', 'loser');
    bR.classList.remove('winner', 'loser');
    laser.classList.add('hidden');
    winBan.classList.add('hidden');
    advCard.classList.add('hidden');
    setSplit(50);
    sfx.play('clash');

    schedule(650, () => { setSplit(62); sfx.play('vote'); });
    schedule(1350, () => { setSplit(38); sfx.play('vote'); });
    schedule(2050, () => { setSplit(30); sfx.play('vote'); });
    schedule(2600, () => {
      bR.classList.add('winner');
      bL.classList.add('loser');
      laser.classList.remove('hidden');
      winBan.classList.remove('hidden');
      sfx.play('win');
    });
    schedule(3800, () => {
      advCard.classList.remove('hidden');
      sfx.play('coin');
    });
    return;
  }

  // BEAT 10: Champion celebration -> Clean "READY TO PLAY?" hold frame
  if (beatNum === 10) {
    const champ = document.getElementById('b10-champ');
    const ready = document.getElementById('b10-ready');
    champ.classList.remove('hidden');
    ready.classList.add('hidden');
    sfx.play('final');
    schedule(500, () => sfx.play('coin'));
    schedule(3400, () => {
      champ.classList.add('hidden');
      ready.classList.remove('hidden');
      sfx.play('starburst');
    });
  }
}

function updateDockUi() {
  const b = BEATS[currentIdx];
  elBugChapter.textContent = b.label;
  elBugMode.textContent = autoMode
    ? isPlaying ? `AUTO · ${b.durationMs ? (b.durationMs / 1000).toFixed(1) + 'S BEAT' : 'HOLD FRAME'}` : 'PAUSED'
    : 'MANUAL STEP MODE';
  btnPlay.textContent = isPlaying ? '⏸' : '▶';
  btnMode.textContent = autoMode ? 'AUTO' : 'STEP';
  btnMode.classList.toggle('on', autoMode);
  btnSfx.textContent = sfx.enabled ? 'SFX ON' : 'SFX OFF';
  btnSfx.classList.toggle('on', sfx.enabled);

  [...elDots.children].forEach((dot, idx) => {
    dot.classList.toggle('active', idx === currentIdx);
    dot.classList.toggle('done', idx < currentIdx);
  });
}

function goToBeat(index, { skipWarp = false } = {}) {
  clearBeatTimers();
  currentIdx = Math.max(0, Math.min(BEATS.length - 1, index));
  const beat = BEATS[currentIdx];

  if (beat.warp && !skipWarp) triggerWarp();

  document.querySelectorAll('.beat').forEach((sec) => {
    sec.classList.toggle('active', Number(sec.dataset.beat) === beat.id);
  });

  beatStartTs = performance.now();
  elDwell.style.width = '0%';
  updateDockUi();
  runBeatChoreography(beat.id);
}

function nextBeat() {
  if (currentIdx < BEATS.length - 1) goToBeat(currentIdx + 1);
  else goToBeat(0);
}

function prevBeat() {
  if (currentIdx > 0) goToBeat(currentIdx - 1);
}

// Dwell progress bar & auto-advance ticker
setInterval(() => {
  const beat = BEATS[currentIdx];
  if (!autoMode || !isPlaying || !beat.durationMs) {
    if (!beat.durationMs) elDwell.style.width = '100%';
    return;
  }
  const elapsed = performance.now() - beatStartTs;
  const pct = Math.min(100, (elapsed / beat.durationMs) * 100);
  elDwell.style.width = `${pct.toFixed(1)}%`;
  if (elapsed >= beat.durationMs) {
    goToBeat(currentIdx + 1);
  }
}, 50);

/* ==================== PRESENTER CONTROLS & SHORTCUTS ==================== */
btnPrev.addEventListener('click', prevBeat);
btnNext.addEventListener('click', nextBeat);
btnPlay.addEventListener('click', () => {
  isPlaying = !isPlaying;
  beatStartTs = performance.now();
  updateDockUi();
});
btnMode.addEventListener('click', () => {
  autoMode = !autoMode;
  beatStartTs = performance.now();
  updateDockUi();
});
btnSfx.addEventListener('click', () => {
  sfx.enabled = !sfx.enabled;
  if (sfx.enabled) sfx.play('coin');
  updateDockUi();
});
btnFs.addEventListener('click', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
});
btnHide.addEventListener('click', () => {
  elDock.classList.toggle('force-hidden');
});

function wakeDock() {
  if (RECORD_MODE) return;
  elDock.classList.remove('dimmed');
  clearTimeout(dockHideTimer);
  dockHideTimer = setTimeout(() => elDock.classList.add('dimmed'), 2600);
}
window.addEventListener('mousemove', wakeDock);
window.addEventListener('pointerdown', () => {
  sfx.ensureCtx();
  wakeDock();
});

window.addEventListener('keydown', (e) => {
  sfx.ensureCtx();
  if (e.key === 'Escape' && window.parent !== window) {
    window.parent.postMessage({ type: 'CLOSE_TUTORIAL' }, location.origin);
    return;
  }
  if (e.key === 'ArrowRight' || e.key === 'PageDown') {
    e.preventDefault();
    nextBeat();
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    e.preventDefault();
    prevBeat();
  } else if (e.key === ' ') {
    e.preventDefault();
    if (!autoMode) {
      nextBeat();
    } else {
      isPlaying = !isPlaying;
      beatStartTs = performance.now();
      updateDockUi();
    }
  } else if (e.key.toLowerCase() === 'm') {
    autoMode = !autoMode;
    beatStartTs = performance.now();
    updateDockUi();
  } else if (e.key.toLowerCase() === 's') {
    sfx.enabled = !sfx.enabled;
    updateDockUi();
  } else if (e.key.toLowerCase() === 'h') {
    elDock.classList.toggle('force-hidden');
  } else if (e.key.toLowerCase() === 'f') {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
    else document.exitFullscreen?.();
  } else if (e.key >= '1' && e.key <= '9') {
    goToBeat(Number(e.key) - 1);
  } else if (e.key === '0') {
    goToBeat(9);
  }
});

if (RECORD_MODE) {
  elDock.classList.add('force-hidden');
  elBugMode.classList.add('hidden');
} else if (EMBEDDED_MODE) {
  elBugMode.classList.add('hidden');
}

// Start on Beat 1 (or ?beat=N)
goToBeat(INITIAL_BEAT, { skipWarp: INITIAL_BEAT > 0 });
wakeDock();

// Expose clean hook for headless video export or presenter debugging
window.__TUTORIAL__ = {
  goToBeat,
  nextBeat,
  prevBeat,
  beats: BEATS,
  setAutoMode: (v) => { autoMode = Boolean(v); updateDockUi(); },
};
