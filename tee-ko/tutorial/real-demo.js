/**
 * Shows the real game pages inside the tutorial: /screen?demo on the big screen and /play?demo on the phone.
 * Both pages take recorded server messages (demo-states.json) via postMessage (see web/shared/demo-socket.mjs),
 * so they render with the game's own code and look exactly like a live game. One iframe pair is reused and
 * laid over the current beat's slots ([data-real="screen"|"phone"]); moving an iframe in the DOM reloads it.
 */
const SELFIE = "/assets/selfie/demo-selfie.jpg";
const SCREEN_W = 1600, SCREEN_H = 900;
const PHONE_W = 390, PHONE_H = 844, STATUS_H = 47; // iPhone 14 points; the page starts under the status bar

const dataP = fetch("./demo-states.json").then((r) => r.json());

function frame(cls, src, w, h) {
  const wrap = document.createElement("div");
  wrap.className = `real-frame ${cls}`;
  wrap.innerHTML = `<iframe src="${src}" width="${w}" height="${h}" tabindex="-1" aria-hidden="true" scrolling="no"></iframe>`;
  (document.getElementById("stage") || document.body).appendChild(wrap); // between the scene and the wipe/start overlays
  const iframe = wrap.querySelector("iframe");
  const ready = new Promise((res) => iframe.addEventListener("load", () => { prepFrame(iframe); setTimeout(res, 400); }, { once: true }));
  return { wrap, iframe, ready, w, h, scale: 1 };
}

const screen = frame("real-screen", "/screen?demo=1", SCREEN_W, SCREEN_H);
const phone = frame("real-phone", "/play?demo=1", PHONE_W, PHONE_H - STATUS_H);
phone.wrap.insertAdjacentHTML("afterbegin", `
  <div class="ios-status"><span class="ios-time">9:41</span><span class="ios-island"></span><span class="ios-icons"><svg class="sig" viewBox="0 0 18 12"><rect x="0" y="7.5" width="3.2" height="4.5" rx="1"/><rect x="4.9" y="5.2" width="3.2" height="6.8" rx="1"/><rect x="9.8" y="2.8" width="3.2" height="9.2" rx="1"/><rect x="14.7" y="0" width="3.2" height="12" rx="1"/></svg><svg class="wifi" viewBox="0 0 16 12"><path d="M8 11.6 5.5 9.1a3.5 3.5 0 0 1 5 0z"/><path d="M3.4 7a6.5 6.5 0 0 1 9.2 0l-1.5 1.5a4.4 4.4 0 0 0-6.2 0z"/><path d="M1.1 4.7a9.7 9.7 0 0 1 13.8 0l-1.5 1.5a7.6 7.6 0 0 0-10.8 0z"/></svg><svg class="bat" viewBox="0 0 27 13"><rect x="0.6" y="0.6" width="23" height="11.8" rx="3.6" fill="none" stroke="currentColor" stroke-opacity="0.4" stroke-width="1.1"/><rect x="2.3" y="2.3" width="19.6" height="8.4" rx="2"/><path d="M25 4.3v4.4a2.3 2.3 0 0 0 0-4.4z" fill-opacity="0.4"/></svg></span></div>`);
phone.wrap.insertAdjacentHTML("beforeend", `<div class="tap-layer"></div>`);

/** The tutorial's iOS camera (selfieCamHtml) is mounted into the phone overlay by the caller. */
export const phoneWrap = phone.wrap;

// Presentation tweaks inside the real pages: no clicks, no host buttons, selfies point at the demo photo
function prepFrame(iframe) {
  const doc = iframe.contentDocument;
  const st = doc.createElement("style");
  st.textContent = `
    html, body { pointer-events: none !important; overflow: hidden !important; }
    #audio-gate, #screen-controls { display: none !important; }
    .tut-hl { outline: 5px solid #FFD23F !important; outline-offset: 5px; animation: tutHl 0.8s ease-in-out infinite alternate !important; }
    @keyframes tutHl { from { outline-color: rgba(255,210,63,0.3); } to { outline-color: #FFD23F; } }`;
  doc.head.appendChild(st);
  // synthetic pointers have no real capture target: let the drawing canvas ignore the capture call
  const proto = iframe.contentWindow.Element.prototype;
  const capture = proto.setPointerCapture;
  proto.setPointerCapture = function (id) { try { capture.call(this, id); } catch {} };
  const fix = () => doc.querySelectorAll('img[src*="/api/avatar/"]').forEach((img) => { img.src = SELFIE; });
  new MutationObserver(fix).observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
}

// Recorded states carry old deadlines: give each a fresh countdown so timers tick like in a game
function fresh(d, secs = 45) {
  const c = structuredClone(d);
  if (c.endsAtMs) c.endsAtMs = Date.now() + secs * 1000;
  return c;
}
async function post(target, msg) {
  await target.ready;
  target.iframe.contentWindow.postMessage(msg, location.origin);
}
const sendScreen = async (key, mod) => {
  let d = fresh((await dataP).screen[key]);
  if (mod) d = mod(d);
  post(screen, { type: "screen_state", cues: [], state: d });
};
let phoneJoined = false;
const sendPhone = async (key, mod) => {
  let d = fresh((await dataP).phone[key]);
  if (mod) d = mod(d);
  const type = phoneJoined ? "player_state" : "joined";
  phoneJoined = true;
  post(phone, { type, playerId: "demo", reconnectToken: "demo", roomCode: d.roomCode, state: d });
};
// play.js: session_expired drops back to the join form, welcome renders it with the room code
const resetPhone = async () => {
  phoneJoined = false;
  await post(phone, { type: "session_expired" });
  post(phone, { type: "welcome", roomCode: (await dataP).screen.lobby.roomCode });
};

const $in = (target, sel) => target.iframe.contentDocument?.querySelector(sel);

// Finger tap on a real element of the phone page; click() runs the page's own UI code (sends are no-ops)
function tap(sel, click = true) {
  const el = typeof sel === "string" ? $in(phone, sel) : sel;
  if (!el) return;
  const r = el.getBoundingClientRect();
  const k = phone.scale;
  const dot = document.createElement("div");
  dot.className = "tap-dot";
  dot.style.left = `${(r.left + r.width / 2) * k}px`;
  dot.style.top = `${(r.top + r.height / 2 + STATUS_H) * k}px`;
  phone.wrap.querySelector(".tap-layer").appendChild(dot);
  setTimeout(() => dot.remove(), 700);
  if (click) el.click();
}
function typeInto(sel, text, later) {
  const el = $in(phone, sel);
  if (!el) return;
  el.value = "";
  [...text].forEach((ch, i) => later(i * 70, () => { el.value += ch; el.dispatchEvent(new Event("input", { bubbles: true })); }));
}
function highlight(target, sel) {
  target.iframe.contentDocument?.querySelectorAll(".tut-hl").forEach((e) => e.classList.remove("tut-hl"));
  if (sel) $in(target, sel)?.classList.add("tut-hl");
}
// Draws strokes on the real canvas with pointer events, so play.js records and renders them itself
function drawOn(sel, strokes, later, ms = 2400) {
  const cvs = [...(phone.iframe.contentDocument?.querySelectorAll(sel) || [])].at(-1); // top layer = ink canvas
  if (!cvs) return;
  const win = phone.iframe.contentWindow;
  const pts = strokes.map((st) => { const p = []; for (let i = 2; i < st.length; i += 2) p.push([st[i], st[i + 1]]); return p; });
  const total = pts.reduce((n, p) => n + p.length, 0);
  let t = 0;
  const per = ms / (total + strokes.length * 2);
  const fire = (type, x, y) => {
    const r = cvs.getBoundingClientRect();
    const ev = new win.PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, pointerType: "touch", clientX: r.left + (x / 320) * r.width, clientY: r.top + (y / 320) * r.height, buttons: type === "pointerup" ? 0 : 1 });
    cvs.dispatchEvent(ev);
  };
  pts.forEach((p, n) => {
    later(t, () => $in(phone, `[data-ink="${strokes[n][0]}"]`)?.click());
    p.forEach(([x, y], j) => {
      const steps = j === 0 ? 1 : 4; // a few in-between points so lines look hand drawn
      const [px, py] = j === 0 ? [x, y] : p[j - 1];
      for (let s = 1; s <= steps; s++) {
        const k = s / steps;
        later((t += per / steps), () => fire(j === 0 ? "pointerdown" : "pointermove", px + (x - px) * k, py + (y - py) * k));
      }
    });
    later((t += per), () => fire("pointerup", p[p.length - 1][0], p[p.length - 1][1]));
    t += per;
  });
}

// Lay the iframes over the active beat's slots, scaled to fit
function place(target, slot, w, h, top = 0) {
  if (!slot) { target.wrap.classList.remove("on"); return; }
  const r = slot.getBoundingClientRect();
  const k = r.width / w;
  target.scale = k;
  Object.assign(target.wrap.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  target.iframe.style.transform = `translateY(${top * k}px) scale(${k})`;
  target.wrap.classList.add("on");
}
let activeRoot = null;
export function layoutReal() {
  place(screen, activeRoot?.querySelector('[data-real="screen"]'), SCREEN_W, SCREEN_H);
  place(phone, activeRoot?.querySelector('[data-real="phone"]'), PHONE_W, PHONE_H, STATUS_H);
  phone.wrap.style.setProperty("--k", phone.scale);
}
window.addEventListener("resize", () => setTimeout(layoutReal, 50));

export function hideReal() {
  activeRoot = null;
  screen.wrap.classList.remove("on");
  phone.wrap.classList.remove("on");
  highlight(screen);
  highlight(phone);
}

/** Starts the real frames for a beat whose markup has data-real slots; returns the helpers its script uses. */
export function showReal(root, after) {
  activeRoot = root;
  highlight(screen);
  highlight(phone);
  after(60, layoutReal);
  after(700, layoutReal); // again once the beat's entrance animation settled
  return { sendScreen, sendPhone, resetPhone, tap, typeInto, highlight, drawOn, screen, phone, $in, data: dataP };
}
