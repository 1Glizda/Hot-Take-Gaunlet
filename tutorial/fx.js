/**
 * Sound and motion for the tutorial, shared by the slide engine (tutorial.js) and the real-page
 * scripts (real-demo.js). Sounds are the game's own cues, played through the big screen's mixer.
 */
import { mixer } from '/screen/audio.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let soundOn = true;

/** Start audio: call from a click, browsers only allow sound after a user gesture. */
export function unlockSound() {
  mixer.init().catch(() => {});
}

export function toggleSound() {
  soundOn = !soundOn;
  mixer.setMuted(!soundOn);
  return soundOn;
}

export function sfx(cue) {
  if (soundOn && mixer.unlocked) mixer.playSfx(cue);
}

// Repeated taps (overtime mashing) would stack into noise: at most one tap sound per 120 ms
let lastTap = 0;
export function tapSfx() {
  const now = performance.now();
  if (now - lastTap < 120) return;
  lastTap = now;
  sfx('sfx_vote_move');
}

function retrigger(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/** White flash over everything plus a short shake of the deck: for clashes and reveals. */
export function impact() {
  if (reduced) return;
  retrigger(document.getElementById('flash-fx'), 'on');
  retrigger(document.body, 'shake'); // the whole page, so the game iframes laid over the slide move with it
}

/** Diagonal wipe in the game's colours; `swap` runs while the wipe covers the screen. */
let wipeTimer = null;
export function wipe(swap) {
  clearTimeout(wipeTimer);
  if (reduced) return swap();
  retrigger(document.getElementById('wipe-fx'), 'on');
  wipeTimer = setTimeout(swap, 300); // the middle of the 0.6 s sweep, when it covers everything
}
