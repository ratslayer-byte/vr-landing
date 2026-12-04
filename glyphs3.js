// Name morph: Inter Tight outlines → RV's cut-paper letters.
const fs = require("fs"); const opentype = require("opentype.js");
const M = "node_modules/@fontsource/";
const load = (p) => { const b = fs.readFileSync(M + p); return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const F = {
  sans: load("inter-tight/files/inter-tight-latin-700-normal.woff"),
  black: load("inter-tight/files/inter-tight-latin-900-normal.woff"),
  light: load("inter-tight/files/inter-tight-latin-400-normal.woff"),
  serifBold: load("playfair-display/files/playfair-display-latin-800-normal.woff"),
  serifIt: load("playfair-display/files/playfair-display-latin-500-italic.woff"),
  serifItLight: load("playfair-display/files/playfair-display-latin-400-italic.woff"),
  cond: load("oswald/files/oswald-latin-600-normal.woff"),
  gothic: load("grenze-gotisch/files/grenze-gotisch-latin-800-normal.woff"),
  script: load("yellowtail/files/yellowtail-latin-400-normal.woff"),
};
const S = 1000;
function rings(font, ch, k, ox = 0) {
  const out = []; let cur = [];
  const f = (x, y) => `${(x * k + ox).toFixed(1)} ${(y * k).toFixed(1)}`;
  for (const c of font.getPath(ch, 0, 0, S).commands) {
    if (c.type === "M") { if (cur.length) out.push(cur.join("")); cur = [`M${f(c.x, c.y)}`]; }
    else if (c.type === "L") cur.push(`L${f(c.x, c.y)}`);
    else if (c.type === "Q") cur.push(`Q${f(c.x1, c.y1)} ${f(c.x, c.y)}`);
    else if (c.type === "C") cur.push(`C${f(c.x1, c.y1)} ${f(c.x2, c.y2)} ${f(c.x, c.y)}`);
    else if (c.type === "Z") cur.push("Z");
  }
  if (cur.length) out.push(cur.join("")); return out;
}
const xH = (font) => { const b = font.getPath("x", 0, 0, S).getBoundingBox(); return b.y2 - b.y1; };
const adv = (font, ch) => (font.charToGlyph(ch).advanceWidth / font.unitsPerEm) * S;
const base = xH(F.sans);
const out = { sans: {}, lines: [] };
for (const ch of new Set("VigneshRavichandran")) out.sans[ch] = { adv: adv(F.sans, ch), r: rings(F.sans, ch, 1) };
// end state: RV's cut-paper letters, traced from his reference image (paper/trace.js → paper/letters.json, image px).
// One scale for both lines, chosen so the name keeps its current size; each line sits on its median bottom edge;
// letters keep the spacing/overlaps they have in the image.
const PAPER = JSON.parse(fs.readFileSync("paper/letters.json", "utf8"));
const median = (v) => { const s = [...v].sort((p, q) => p - q); return s[s.length >> 1]; };
const paperRings = (l, k, x0, y0) => l.loops.map((P) => "M" + P.map(([x, y]) => `${((x - x0) * k).toFixed(1)} ${((y - y0) * k).toFixed(1)}`).join("L") + "Z");
function paperLine(ln, k, gap) {
  const y0 = median(ln.map((l) => l.y2 + 1));
  return ln.map((l, i) => ({
    adv: (i < ln.length - 1 ? (ln[i + 1].x1 - l.x1) * k : (l.x2 + 1 - l.x1) * k) - (i < ln.length - 1 ? gap : 0),
    r: paperRings(l, k, l.x1, y0),
    tex: { x: +(-l.x1 * k).toFixed(1), y: +(-y0 * k).toFixed(1), k: +k.toFixed(4) },
  }));
}
{
  const curW = [4177, 7652];   // widths of the two lines in the previous end state (keep the size)
  const ink = PAPER.map((ln) => ln[ln.length - 1].x2 + 1 - ln[0].x1);
  const k = (curW[0] + curW[1]) / (ink[0] + ink[1]);
  out.lines = PAPER.map((ln, li) => paperLine(ln, k, 18).map((g, i) => ({ ch: "VigneshRavichandran"[li ? 7 + i : i], font: "paper", outline: false, ...g })));
}
// footer: uppercase VIGNESH resting in Libre Baskerville 700 (outlines baked here, the font isn't shipped), morphing on hover into the cut-paper letters.
const BASK = load("libre-baskerville/files/libre-baskerville-latin-700-normal.woff");
const capH = (font) => { const b = font.getPath("H", 0, 0, S).getBoundingBox(); return b.y2 - b.y1; };
const capBase = capH(BASK);
out.foot = {
  base: Object.fromEntries([..."VIGNESH"].map((ch) => [ch, { adv: adv(BASK, ch), r: rings(BASK, ch, 1) }])),
  // hover end state: the same cut-paper VIGNESH, shape only (the footer wash shows through), at the current cap height
  paper: (() => { const ln = PAPER[0], k = capBase / median(ln.map((l) => l.y2 + 1 - l.y1)); return paperLine(ln, k, 12).map((g, i) => ({ ch: "VIGNESH"[i], adv: g.adv, r: g.r })); })(),
};
fs.writeFileSync("src/glyphs3.json", JSON.stringify(out));
console.log(out.lines.map((l) => l.map((g) => `${g.ch}:${g.adv.toFixed(0)}`).join(" ")).join(" | "));

// menu: WORK / ABOUT / CONTACT in Inter Tight 400 (the nav face) morphing into RV's colour cut-paper alphabet, thinned
// (paper/menu-trace.js on paper/alphabet.jpg → paper/menu-letters.json, image px). Each letter keeps its scrap's colour.
{
  const P = JSON.parse(fs.readFileSync("paper/menu-letters.json", "utf8"));
  const ar = (l) => Math.abs(l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
  for (const ch in P) { const L = P[ch], big = Math.max(...L.loops.map(ar)); L.loops = L.loops.filter((l) => ar(l) > big * 0.05); }
  const hs = [..."ABCKNORTUWV"].map((ch) => P[ch]).map((l) => l.y2 - l.y1)   // the menu set only, so adding letters never resizes the menu
   .sort((a, b) => a - b), med = hs[hs.length >> 1];
  const cap = capH(F.light), k = (cap * 1.3) / med;
  const vivid = ([r, g, b]) => { const m = (r + g + b) / 3; return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(m + (v - m) * 1.15))).toString(16).padStart(2, "0")).join(""); };
  const WORDS = ["WORK", "ABOUT", "CONTACT", "VIEW", "NEXT", "PREV"];   // VIEW / NEXT / PREV: the Work card cursor
  out.menu = { base: {}, paper: {}, colours: {} };
  for (const w of WORDS) {
    out.menu.base[w] = [...w].map((ch) => ({ adv: adv(F.light, ch) + 10, r: rings(F.light, ch, 1) }));
    out.menu.paper[w] = [...w].map((ch) => { const L = P[ch], wd = (L.x2 - L.x1) * k;
      return { adv: wd + 50, r: L.loops.map((l) => "M" + l.map(([x, y]) => `${((x - L.x1) * k + 25).toFixed(1)} ${((y - L.y2) * k).toFixed(1)}`).join("L") + "Z") }; });
    out.menu.colours[w] = [...w].map((ch) => vivid(P[ch].col));
  }
  // RV mark: Inter Tight 400 like the menu → the paper-cut R (yellow) and V (red)
  {
    out.menu.base.RV = [..."RV"].map((ch) => ({ adv: adv(F.light, ch) + 10, r: rings(F.light, ch, 1) }));
    out.menu.paper.RV = ["R", "V"].map((ch) => { const L = P[ch], wd = (L.x2 - L.x1) * k;
      return { adv: wd + 50, r: L.loops.map((l) => "M" + l.map(([x, y]) => `${((x - L.x1) * k + 25).toFixed(1)} ${((y - L.y2) * k).toFixed(1)}`).join("L") + "Z") }; });
    out.menu.colours.RV = [vivid(P.O.col), vivid(P.B.col)];   // yellow R, red V (from the O and B scraps)
  }
  fs.writeFileSync("src/glyphs3.json", JSON.stringify(out));
}
