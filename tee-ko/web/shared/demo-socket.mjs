// ?demo: the tutorial drives /screen and /play with recorded server messages (postMessage) instead of a live socket
export const DEMO = new URLSearchParams(location.search).has("demo");

export function demoSocket() {
  const sock = new EventTarget();
  sock.readyState = 1;
  sock.send = () => {};
  sock.close = () => {};
  window.addEventListener("message", (e) => {
    if (e.origin === location.origin && e.data?.type) {
      sock.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(e.data) }));
    }
  });
  return sock;
}
