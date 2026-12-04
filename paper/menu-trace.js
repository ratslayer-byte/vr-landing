// trace chosen letters from the alphabet, thinned by eroding the paper shape R px (euclidean-ish chamfer)
// usage: node paper/menu-trace.js <alphabet.bmp> <thin px> <out.json> [letters, e.g. EPX: trace only these and merge into out.json]. Letters use 16px; V is already a thin chevron, so it uses 9px (merged by hand).
const fs = require("fs");
const [, , bmp, R, outp, only] = process.argv;
const b = fs.readFileSync(bmp);
const off = b.readUInt32LE(10), W = b.readInt32LE(18), H0 = b.readInt32LE(22), H = Math.abs(H0), bpp = b.readUInt16LE(28) / 8, row = Math.ceil((W * bpp) / 4) * 4;
const px = (x, y) => { const sy = H0 < 0 ? y : H - 1 - y, o = off + sy * row + x * bpp; return [b[o + 2], b[o + 1], b[o]]; };
const M = new Uint8Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const [r, g, bl] = px(x, y); const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl); M[y * W + x] = (mx - mn > 22 || mx < 228) ? 1 : 0; }
const lab = new Int32Array(W * H); let nid = 0; const info = {};
for (let p = 0; p < W * H; p++) if (M[p] && !lab[p]) { const id = ++nid, st = [p]; lab[p] = id; let n = 0, sx = 0, sy = 0;
  while (st.length) { const q = st.pop(); n++; sx += q % W; sy += (q / W) | 0; for (const r of [q - 1, q + 1, q - W, q + W]) if (r >= 0 && r < W * H && M[r] && !lab[r]) { lab[r] = id; st.push(r); } }
  info[id] = { n, cx: sx / n, cy: sy / n }; }
// find the component nearest each expected letter centre (from the component listing)
const WANT = { A: [301, 172], B: [467, 160], C: [631, 160], K: [283, 702], N: [868, 690], O: [292, 921], R: [897, 941], T: [486, 1159], U: [680, 1093], W: [296, 1358], V: [885, 1152],
  E: [915, 160], I: [790, 405], P: [480, 925], X: [500, 1345] };   // E I P X: for the Work cursor (VIEW / NEXT / PREV)
const ids = {};
for (const [ch, [x, y]] of Object.entries(WANT)) { if (only && !only.includes(ch)) continue; let best = 0, bd = 1e12; for (const id in info) { if (info[id].n < 1500) continue; const d = (info[id].cx - x) ** 2 + (info[id].cy - y) ** 2; if (d < bd) { bd = d; best = +id; } } ids[ch] = best; }
const area = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
function rdp(P, e) { if (P.length < 3) return P; let d = 0, k = 0; const a = P[0], z = P[P.length - 1], dx = z[0] - a[0], dy = z[1] - a[1], l = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < P.length - 1; i++) { const v = Math.abs(dy * P[i][0] - dx * P[i][1] + z[0] * a[1] - z[1] * a[0]) / l; if (v > d) { d = v; k = i; } }
  return d > e ? [...rdp(P.slice(0, k + 1), e).slice(0, -1), ...rdp(P.slice(k), e)] : [a, z]; }
const closed = (P, e) => { let k = 0, d = 0; P.forEach((p, i) => { const v = Math.hypot(p[0] - P[0][0], p[1] - P[0][1]); if (v > d) { d = v; k = i; } });
  return [...rdp(P.slice(0, k + 1), e).slice(0, -1), ...rdp([...P.slice(k), P[0]], e).slice(0, -1)]; };
const out = only && fs.existsSync(outp) ? JSON.parse(fs.readFileSync(outp, "utf8")) : {};
for (const [ch, id] of Object.entries(ids)) {
  let x1 = W, y1 = H, x2 = 0, y2 = 0, cr = 0, cg = 0, cb = 0, n = 0;
  for (let p = 0; p < W * H; p++) if (lab[p] === id) { const x = p % W, y = (p / W) | 0; x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y); }
  const pad = 2, w = x2 - x1 + 1 + pad * 2, h = y2 - y1 + 1 + pad * 2;
  // chamfer distance to the outside (3-4 metric, /3 ≈ px)
  const D = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const gx = x + x1 - pad, gy = y + y1 - pad; const inside = gx >= 0 && gy >= 0 && gx < W && gy < H && lab[gy * W + gx] === id;
    D[y * w + x] = inside ? 1e6 : 0; if (inside) { const c = px(gx, gy); cr += c[0]; cg += c[1]; cb += c[2]; n++; } }
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : D[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!D[i]) continue; D[i] = Math.min(D[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4); }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (!D[i]) continue; D[i] = Math.min(D[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4); }
  const E = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) E[i] = D[i] / 3 > +R ? 1 : 0;
  // grow back the corners a touch so cut edges stay crisp: opening = erode R then dilate R*0.35
  const back = +R * 0.35, F = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) F[i] = E[i] ? 0 : 1e6;
  const fat = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 1e6 : F[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; F[i] = Math.min(F[i], fat(x - 1, y) + 3, fat(x, y - 1) + 3, fat(x - 1, y - 1) + 4, fat(x + 1, y - 1) + 4); }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; F[i] = Math.min(F[i], fat(x + 1, y) + 3, fat(x, y + 1) + 3, fat(x + 1, y + 1) + 4, fat(x - 1, y + 1) + 4); }
  const In = (x, y) => x >= 0 && y >= 0 && x < w && y < h && F[y * w + x] / 3 <= back && D[y * w + x] > 0;
  // boundary loops on the pixel-corner lattice
  const next = new Map(); const key = (x, y) => (x + 5) * 100000 + (y + 5);
  const add = (a, bb) => { const k = key(...a); if (!next.has(k)) next.set(k, []); next.get(k).push(bb); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (!In(x, y)) continue;
    if (!In(x, y - 1)) add([x, y], [x + 1, y]); if (!In(x + 1, y)) add([x + 1, y], [x + 1, y + 1]);
    if (!In(x, y + 1)) add([x + 1, y + 1], [x, y + 1]); if (!In(x - 1, y)) add([x, y + 1], [x, y]); }
  const loops = [];
  while (next.size) { const [s0] = next.keys(); let s = s0; const pts = [];
    while (next.has(s)) { const l = next.get(s), v = l.pop(); if (!l.length) next.delete(s); pts.push([Math.floor(s / 100000) - 5 + x1 - pad, (s % 100000) - 5 + y1 - pad]); s = key(...v); if (s === s0) break; }
    if (pts.length > 8 && Math.abs(area(pts)) > 120) loops.push(closed(pts, 1.2)); }
  let bx1 = 1e9, by1 = 1e9, bx2 = -1e9, by2 = -1e9; loops.forEach((P) => P.forEach(([x, y]) => { bx1 = Math.min(bx1, x); bx2 = Math.max(bx2, x); by1 = Math.min(by1, y); by2 = Math.max(by2, y); }));
  out[ch] = { loops, x1: bx1, y1: by1, x2: bx2, y2: by2, col: [cr / n, cg / n, cb / n].map(Math.round) };
  console.log(ch, id, "loops", loops.length, loops.map((l) => l.length).join("/"), "h", by2 - by1, "w", bx2 - bx1, out[ch].col.join(","));
}
fs.writeFileSync(outp, JSON.stringify(out));
