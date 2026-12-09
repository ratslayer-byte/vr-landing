// Shared wire format for input samples (9 bytes, binary).
//  u8  flags     bit0 = finger down, bit1 = eraser
//  u8  stroke    increments for every new touch, so a lost "up" never joins strokes
//  u16 seq       wraps; used for loss stats
//  u16 x, u16 y  normalized 0..65535 inside the shared drawing area
//  u8  pressure  0..255 (force if the device reports it, else 128)
export const SAMPLE_BYTES = 9;
export const RATE_HZ = 100;

export function encodeSample(s) {
  const b = new ArrayBuffer(SAMPLE_BYTES);
  const v = new DataView(b);
  v.setUint8(0, (s.down ? 1 : 0) | (s.eraser ? 2 : 0));
  v.setUint8(1, s.stroke & 255);
  v.setUint16(2, s.seq & 65535);
  v.setUint16(4, Math.round(clamp01(s.x) * 65535));
  v.setUint16(6, Math.round(clamp01(s.y) * 65535));
  v.setUint8(8, Math.round(clamp01(s.p) * 255));
  return b;
}

export function decodeSample(buf) {
  const v = new DataView(buf);
  const f = v.getUint8(0);
  return {
    down: !!(f & 1), eraser: !!(f & 2),
    stroke: v.getUint8(1), seq: v.getUint16(2),
    x: v.getUint16(4) / 65535, y: v.getUint16(6) / 65535,
    p: v.getUint8(8) / 255,
  };
}

// Air-aim packet (20 bytes): the phone's own angles, so the screen can line them up in time,
// filter them and project them (SkyShot's AimTracker / OneEuroFilter / AimCentre).
//  u8 flags (bit0 down, bit1 eraser) · u8 stroke · u16 seq · f64 ts (phone seconds)
//  f32 az (deg, grows turning left) · f32 el (deg, grows tilting up)
export const AIR_BYTES = 20;
export function encodeAir(s) {
  const b = new ArrayBuffer(AIR_BYTES), v = new DataView(b);
  v.setUint8(0, (s.down ? 1 : 0) | (s.eraser ? 2 : 0));
  v.setUint8(1, s.stroke & 255);
  v.setUint16(2, s.seq & 65535);
  v.setFloat64(4, s.ts);
  v.setFloat32(12, s.az);
  v.setFloat32(16, s.el);
  return b;
}
export function decodeAir(buf) {
  const v = new DataView(buf), f = v.getUint8(0);
  return { down: !!(f & 1), eraser: !!(f & 2), stroke: v.getUint8(1), seq: v.getUint16(2),
    ts: v.getFloat64(4), az: v.getFloat32(12), el: v.getFloat32(16) };
}

const clamp01 =(n) => (n < 0 ? 0 : n > 1 ? 1 : n);

export const RTC_CONFIG = {
  // Wi-Fi only: LAN host candidates. No STUN, so nothing (not even your public IP) goes to a
  // third party; if WebRTC can't connect, input falls back to the WebSocket on this Mac.
  iceServers: [],
};

export function wsUrl(room, role) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}/ws?room=${room}&role=${role}&v=2`;
}
