/**
 * Versioned JSON message envelope builders & validators for LAN WebSocket protocol.
 */

export const PROTOCOL_VERSION = 1;

export function makeEnvelope(type, data = {}, seq = 0) {
  return {
    t: type,
    v: PROTOCOL_VERSION,
    seq,
    ts: Date.now(),
    d: data,
  };
}

export function encodeEnvelope(type, data = {}, seq = 0) {
  return JSON.stringify(makeEnvelope(type, data, seq));
}

export function parseClientMessage(raw) {
  let msg;
  try {
    const txt = typeof raw === 'string' ? raw : raw.toString('utf8');
    msg = JSON.parse(txt);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return null;
  return {
    t: msg.t,
    v: msg.v || 1,
    d: msg.d && typeof msg.d === 'object' ? msg.d : {},
  };
}
