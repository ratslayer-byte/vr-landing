// trace the paper-cut letters: threshold → components → boundary loops → RDP
const fs = require("fs");
const b = fs.readFileSync(process.argv[2]);
const off = b.readUInt32LE(10), W = b.readInt32LE(18), H0 = b.readInt32LE(22), H = Math.abs(H0), bpp = b.readUInt16LE(28) / 8;
const row = Math.ceil((W * bpp) / 4) * 4;
const L = new Float32Array(W * H);
for (let y = 0; y < H; y++) { const sy = H0 < 0 ? y : H - 1 - y; for (let x = 0; x < W; x++) { const o = off + sy * row + x * bpp; L[y * W + x] = 0.114 * b[o] + 0.587 * b[o + 1] + 0.299 * b[o + 2]; } }
const T = +process.argv[3] || 100;
const M = new Uint8Array(W * H);
for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { let s = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += L[(y + j) * W + x + i]; M[y * W + x] = s / 9 > T ? 1 : 0; }
// components
const lab = new Int32Array(W * H); const comps = [];
for (let p = 0; p < W * H; p++) if (M[p] && !lab[p]) {
  const id = comps.length + 1, st = [p]; lab[p] = id; let n = 0, x1 = W, y1 = H, x2 = 0, y2 = 0;
  while (st.length) { const q = st.pop(), x = q % W, y = (q / W) | 0; n++; if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
    for (const r of [q - 1, q + 1, q - W, q + W]) if (M[r] && !lab[r]) { lab[r] = id; st.push(r); } }
  comps.push({ id, n, x1, y1, x2, y2 });
}
const big = comps.filter((c) => c.n > 800);
// boundary loops of one component (pixel-corner lattice), outer + holes
function loops(c) {
  const inC = (x, y) => x >= 0 && y >= 0 && x < W && y < H && lab[y * W + x] === c.id;
  const next = new Map(); const key = (x, y) => x * 100000 + y;
  for (let y = c.y1 - 1; y <= c.y2 + 1; y++) for (let x = c.x1 - 1; x <= c.x2 + 1; x++) {
    if (!inC(x, y)) continue;
    // edges oriented with the shape on the right (screen coords)
    if (!inC(x, y - 1)) next.set(key(x, y), [x + 1, y]);
    if (!inC(x + 1, y)) next.set(key(x + 1, y) + 0.5, [x + 1, y + 1]);
    if (!inC(x, y + 1)) next.set(key(x + 1, y + 1) + 0.25, [x, y + 1]);
    if (!inC(x - 1, y)) next.set(key(x, y + 1) + 0.75, [x, y]);
  }
  // re-key by start vertex with possible multiple outgoing: store lists
  const out = new Map();
  for (const [k, v] of next) { const s = Math.floor(k); if (!out.has(s)) out.set(s, []); out.get(s).push(v); }
  const res = [];
  while (out.size) {
    const [s0] = out.keys(); const pts = []; let s = s0;
    while (out.has(s)) { const lst = out.get(s); const v = lst.pop(); if (!lst.length) out.delete(s); pts.push([Math.floor(s / 100000), s % 100000]); s = key(v[0], v[1]); if (s === s0) break; }
    if (pts.length > 8) res.push(pts);
  }
  return res;
}
const area = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
function rdp(P, e) {
  if (P.length < 3) return P;
  let d = 0, k = 0; const [a, z] = [P[0], P[P.length - 1]]; const dx = z[0] - a[0], dy = z[1] - a[1], l = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < P.length - 1; i++) { const v = Math.abs(dy * P[i][0] - dx * P[i][1] + z[0] * a[1] - z[1] * a[0]) / l; if (v > d) { d = v; k = i; } }
  return d > e ? [...rdp(P.slice(0, k + 1), e).slice(0, -1), ...rdp(P.slice(k), e)] : [a, z];
}
const closed = (P, e) => { // split at the farthest point from P[0] so both halves are open polylines
  let k = 0, d = 0; P.forEach((p, i) => { const v = Math.hypot(p[0] - P[0][0], p[1] - P[0][1]); if (v > d) { d = v; k = i; } });
  return [...rdp(P.slice(0, k + 1), e).slice(0, -1), ...rdp([...P.slice(k), P[0]], e).slice(0, -1)];
};
const letters = big.map((c) => ({ ...c, cy: (c.y1 + c.y2) / 2, loops: loops(c).filter((P) => Math.abs(area(P)) > 150).map((P) => closed(P, 1.1)) }));
letters.sort((a, b) => (a.cy < 436) - (b.cy < 436) || a.x1 - b.x1);
const lines = [letters.filter((l) => l.cy < 436), letters.filter((l) => l.cy >= 436)];
for (const ln of lines) ln.sort((a, b) => a.x1 - b.x1);
console.error(lines.map((ln) => ln.map((l) => `${l.x1}-${l.x2}x${l.y1}-${l.y2} loops${l.loops.length} pts${l.loops.map((p) => p.length).join("/")}`).join("\n")).join("\n---\n"));
fs.writeFileSync(process.argv[4], JSON.stringify(lines.map((ln) => ln.map(({ x1, y1, x2, y2, loops }) => ({ x1, y1, x2, y2, loops })))));
