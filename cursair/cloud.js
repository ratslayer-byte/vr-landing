// Cloud pairing, for the public website, where no Cursair server runs on a Mac.
//
// A free matchmaker (PeerJS's public broker) introduces the phone and the page, then they talk over a
// direct WebRTC link. cloudSocket() returns a WebSocket-shaped pipe over that link, and it behaves like
// the Mac server's relay (peer-joined / peer-left, everything forwarded as is), so the pairing code on
// both sides stays exactly the same.
//
// What leaves the devices: the broker sees a random room id and the connection offers (which carry
// network addresses), and a STUN server tells each side its public address. Drawing never goes
// through either of them.

export const CLOUD_RTC = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

let lib = null;
const loadPeer = () => lib || (lib = new Promise((res, rej) => {
  if (window.peerjs) return res(window.peerjs);
  const s = document.createElement('script');
  s.src = new URL('peerjs.min.js', import.meta.url).href;
  s.onload = () => (window.peerjs ? res(window.peerjs) : rej(new Error('peerjs')));
  s.onerror = rej;
  document.head.append(s);
}));

export function cloudSocket(room, role) {
  let peer = null, conn = null, closed = false;
  const other = role === 'pad' ? 'screen' : 'pad';
  const sock = {
    readyState: 0, binaryType: 'arraybuffer', onopen: null, onmessage: null, onclose: null,
    send(d) { if (conn && conn.open) conn.send(d); },
    close() { done(1000); },
  };
  const emit = (data) => sock.onmessage && sock.onmessage({ data });
  const opened = () => { sock.readyState = 1; sock.onopen && sock.onopen(); };
  function done(code) {
    if (closed) return;
    closed = true; sock.readyState = 3;
    try { peer && peer.destroy(); } catch {}
    sock.onclose && sock.onclose({ code });
  }
  const id = (r) => `cursair-${room}-${r}`;
  function wire(c) { // the newest phone wins, like on the Mac
    if (conn && conn !== c) { try { conn.close(); } catch {} }
    conn = c;
    c.on('open', () => { if (role === 'pad') opened(); emit(JSON.stringify({ type: 'peer-joined', role: other })); });
    c.on('data', (d) => emit(d instanceof Uint8Array ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d));
    c.on('close', () => {
      if (conn !== c) return;
      conn = null;
      if (role === 'pad') done(1006); // the pad reconnects on its own
      else emit(JSON.stringify({ type: 'peer-left', role: 'pad' }));
    });
  }
  loadPeer().then(({ Peer }) => {
    if (closed) return;
    peer = new Peer(role === 'screen' ? id('screen') : undefined, { config: CLOUD_RTC, debug: 0 });
    peer.on('open', () => {
      if (role === 'screen') opened();
      else wire(peer.connect(id('screen'), { reliable: true, serialization: 'raw' }));
    });
    if (role === 'screen') peer.on('connection', wire);
    peer.on('error', (e) => done(e.type === 'unavailable-id' ? 4000 : e.type === 'peer-unavailable' ? 1006 : 4002));
    peer.on('disconnected', () => { if (!closed) { try { peer.reconnect(); } catch {} } }); // an open link keeps working meanwhile
  }, () => done(4002));
  return sock;
}
