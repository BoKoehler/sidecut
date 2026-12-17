// Two ways to talk to friends, with the same small interface:
//  - Trystero: WebRTC peer-to-peer, signalled over public Nostr relays.
//    No server of our own; works on most home networks.
//  - BroadcastChannel: tabs in the same browser (for testing: ?net=local).
//
// room = { selfId, send(type, data, peerId?), sendState(floats), on(type, fn),
//          onState(fn), onJoin(fn), onLeave(fn), peers(), leave() }

const APP_ID = 'sidecut-snowboarding-v1';

export async function openRoom(code, { local = false } = {}) {
  return local ? localRoom(code) : trysteroRoom(code);
}

async function trysteroRoom(code) {
  const { joinRoom, getRelaySockets } = await import('trystero');
  const room = joinRoom({ appId: APP_ID, identity: 'none' }, 'party-' + code);
  const [sendMsg, getMsg] = pair(room.makeAction('msg'));
  const [sendSt, getSt] = pair(room.makeAction('st'));
  const handlers = {}, stateFns = [], joinFns = [], leaveFns = [];
  const peers = new Set();
  getMsg((data, from) => { const fns = handlers[data && data.t]; if (fns) for (const fn of fns) fn(data.d, from); });
  getSt((data, from) => {
    const f = toFloats(data);
    if (f) for (const fn of stateFns) fn(f, from);
  });
  room.onPeerJoin((p) => { const id = peerIdOf(p); peers.add(id); for (const fn of joinFns) fn(id); });
  room.onPeerLeave((p) => { const id = peerIdOf(p); peers.delete(id); for (const fn of leaveFns) fn(id); });
  if (typeof room.onError === 'function') room.onError((e) => console.warn('[party]', e && e.message));
  return {
    selfId: Math.random().toString(36).slice(2, 10),
    send(type, d, to) { sendMsg({ t: type, d }, to ? { target: to } : undefined); },
    sendState(floats) { sendSt(floats); },
    on(type, fn) { (handlers[type] ||= []).push(fn); },
    onState(fn) { stateFns.push(fn); },
    onJoin(fn) { joinFns.push(fn); },
    onLeave(fn) { leaveFns.push(fn); },
    peers: () => [...peers],
    // how many matchmaking relays we actually reached (0 = probably a blocked network)
    relays() {
      try {
        const socks = Object.values(getRelaySockets ? getRelaySockets() : {});
        return { open: socks.filter((ws) => ws && ws.readyState === 1).length, total: socks.length };
      } catch { return { open: -1, total: 0 }; }
    },
    leave() { try { room.leave(); } catch { /* already gone */ } },
  };
}

// Trystero's action API has changed shape over versions; accept both.
function pair(action) {
  if (Array.isArray(action)) {
    const [send, get] = action;
    return [(d, o) => send(d, o && o.target), (fn) => get((data, peer) => fn(data, peerIdOf(peer)))];
  }
  return [
    (d, o) => { const p = action.send(d, o); if (p && p.catch) p.catch(() => {}); },
    (fn) => action.onMessage((data, meta) => fn(data, peerIdOf(meta))),
  ];
}
function peerIdOf(p) { return typeof p === 'string' ? p : p && (p.peerId || p.id || p.userId) || String(p); }

function toFloats(data) {
  if (data instanceof Float32Array) return data;
  if (data instanceof ArrayBuffer) return new Float32Array(data.slice(0));
  if (ArrayBuffer.isView(data)) return new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  if (Array.isArray(data)) return Float32Array.from(data);
  if (data && typeof data === 'object') { const v = Object.values(data); if (v.length && typeof v[0] === 'number') return Float32Array.from(v); }
  return null;
}

function localRoom(code) {
  const ch = new BroadcastChannel('sidecut-' + code);
  const selfId = Math.random().toString(36).slice(2, 10);
  const handlers = {}, stateFns = [], joinFns = [], leaveFns = [];
  const seen = new Map();
  const post = (m) => ch.postMessage({ ...m, from: selfId });
  ch.onmessage = (ev) => {
    const m = ev.data;
    if (!m || m.from === selfId || (m.to && m.to !== selfId)) return;
    const known = seen.has(m.from);
    seen.set(m.from, performance.now());
    if (!known) { for (const fn of joinFns) fn(m.from); post({ k: 'hi' }); }
    if (m.k === 'msg') { const fns = handlers[m.t]; if (fns) for (const fn of fns) fn(m.d, m.from); }
    else if (m.k === 'st') for (const fn of stateFns) fn(new Float32Array(m.d), m.from);
    else if (m.k === 'bye') { seen.delete(m.from); for (const fn of leaveFns) fn(m.from); }
  };
  const beat = setInterval(() => {
    post({ k: 'hi' });
    const now = performance.now();
    for (const [id, t] of seen) if (now - t > 4000) { seen.delete(id); for (const fn of leaveFns) fn(id); }
  }, 1000);
  setTimeout(() => post({ k: 'hi' }), 50);
  const bye = () => post({ k: 'bye' });
  window.addEventListener('pagehide', bye);
  return {
    selfId,
    send(type, d, to) { post({ k: 'msg', t: type, d, to }); },
    sendState(floats) { post({ k: 'st', d: floats.buffer.slice(0) }); },
    on(type, fn) { (handlers[type] ||= []).push(fn); },
    onState(fn) { stateFns.push(fn); },
    onJoin(fn) { joinFns.push(fn); },
    onLeave(fn) { leaveFns.push(fn); },
    peers: () => [...seen.keys()],
    relays: () => ({ open: 1, total: 1 }),
    leave() { bye(); clearInterval(beat); window.removeEventListener('pagehide', bye); ch.close(); },
  };
}
