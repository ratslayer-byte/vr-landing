// Ink: PhoneDraw's brushes on a canvas, shared by the canvas app and the about page.
//
// Four brushes, from fine to bold:
//   pen     a thin, crisp line
//   marker  a solid, even line
//   chalk   a solid core, dry grain and short streaks along the edges
//   brush   ink that thins when you move fast and has bristle texture
//
// Strokes are kept as normalised points (0..1), so undo and resizing can redraw them. All the
// texture comes from seeded noise, so the same stroke always gets exactly the same marks.
//
// Classic script: sets window.createInk (and window.inkRnd). Works with <script src> and with
// `import './ink.js'` from a module.
(function () {
  function rnd(a, b, c) {
    let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  // how wide each brush is, relative to the stroke size
  const SCALE = { pen: 0.3, marker: 0.8, chalk: 1, brush: 1.15 };

  function createInk(canvas, opt = {}) {
    const ctx = canvas.getContext('2d');
    let W = 1, H = 1, DPR = 1, live = null, replaying = 0;
    const strokes = [], grains = new Map();

    function grain(color) { // the colour with tiny dry holes punched through it
      let pat = grains.get(color);
      if (pat) return pat;
      const N = 160, c = document.createElement('canvas'); c.width = c.height = N;
      const g = c.getContext('2d');
      g.fillStyle = color; g.fillRect(0, 0, N, N);
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 900; i++) {
        g.globalAlpha = 0.25 + rnd(i, 4, 7) * 0.75;
        g.beginPath(); g.arc(rnd(i, 1, 7) * N, rnd(i, 2, 7) * N, 0.35 + rnd(i, 3, 7) * 0.9, 0, Math.PI * 2); g.fill();
      }
      for (let i = 0; i < 60; i++) { // short dry streaks
        const x = rnd(i, 5, 9) * N, y = rnd(i, 6, 9) * N, a = rnd(i, 7, 9) * Math.PI, l = 2 + rnd(i, 8, 9) * 5;
        g.globalAlpha = 0.3 + rnd(i, 10, 9) * 0.5; g.lineWidth = 0.6; g.strokeStyle = '#000';
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
      }
      pat = ctx.createPattern(c, 'repeat'); grains.set(color, pat);
      return pat;
    }
    const kindOf = (s) => (SCALE[s.kind] ? s.kind : 'chalk');
    const widthFor = (s, p) => s.size * (W / 1000) * (0.55 + p * 0.9) * (s.eraser ? 1 : SCALE[kindOf(s)]);

    // chalk: ragged edge at (x, y) with unit normal (nx, ny), short streaks running along the stroke
    function fringe(s, x, y, nx, ny, w, i, k) {
      const tx = ny, ty = -nx;
      for (let side = -1; side <= 1; side += 2) {
        const sd = side > 0 ? 1 : 2, r = (j) => rnd(s.seed, i, k * 16 + sd * 8 + j);
        if (r(0) < 0.8) {
          const off = w / 2 * (0.8 + r(1) * 0.24), l = Math.max(1.5, w * (0.08 + r(2) * 0.18));
          const px = x + nx * off * side, py = y + ny * off * side;
          ctx.globalAlpha = 0.5 + r(3) * 0.5;
          ctx.lineWidth = Math.max(0.8, w * (0.04 + r(4) * 0.05));
          ctx.beginPath(); ctx.moveTo(px - tx * l / 2, py - ty * l / 2); ctx.lineTo(px + tx * l / 2, py + ty * l / 2); ctx.stroke();
        }
        if (r(5) < 0.06) {
          const off = w / 2 * (1.08 + r(6) * 0.35);
          ctx.globalAlpha = 0.55; ctx.lineWidth = Math.max(0.7, w * 0.04);
          const px = x + nx * off * side, py = y + ny * off * side;
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + tx * 1.5, py + ty * 1.5); ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }
    const curve = (x0, y0, cx, cy, x1, y1) => { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(cx, cy, x1, y1); ctx.stroke(); };

    // one piece of stroke: a quadratic from mid(a,b) to mid(b,c) with b as the control point
    function seg(s, a, b, c, i) {
      const x0 = (a.x + b.x) / 2 * W, y0 = (a.y + b.y) / 2 * H, cx = b.x * W, cy = b.y * H;
      const x1 = (b.x + c.x) / 2 * W, y1 = (b.y + c.y) / 2 * H;
      let w = widthFor(s, b.p);
      ctx.save(); ctx.scale(DPR, DPR); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (s.eraser) {
        ctx.globalCompositeOperation = 'destination-out'; ctx.strokeStyle = '#000'; ctx.lineWidth = w;
        curve(x0, y0, cx, cy, x1, y1); ctx.restore(); return;
      }
      const kind = kindOf(s);
      if (kind === 'pen' || kind === 'marker') {
        ctx.strokeStyle = s.color; ctx.lineWidth = Math.max(1.4, w); curve(x0, y0, cx, cy, x1, y1);
      } else if (kind === 'brush') {
        // thins as you speed up, swells as you slow down; tapers in at the start
        const d = Math.hypot((b.x - a.x) * W, (b.y - a.y) * H);
        w *= Math.min(1.15, Math.max(0.3, 1.25 - d / 26)) * Math.min(1, 0.3 + i * 0.14);
        ctx.strokeStyle = s.color; ctx.lineWidth = Math.max(1, w); curve(x0, y0, cx, cy, x1, y1);
        const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
        ctx.lineWidth = Math.max(0.6, w * 0.12);
        for (let k = 0; k < 5; k++) { // bristles
          if (rnd(s.seed, i, k) < 0.2) continue;
          const off = (k / 4 - 0.5) * w * 0.98 + (rnd(s.seed, i, k + 9) - 0.5) * w * 0.12;
          ctx.globalAlpha = 0.3 + rnd(s.seed, i, k + 20) * 0.45;
          curve(x0 + nx * off, y0 + ny * off, cx + nx * off, cy + ny * off, x1 + nx * off, y1 + ny * off);
        }
      } else { // chalk
        ctx.strokeStyle = grain(s.color); ctx.lineWidth = w * 0.86; curve(x0, y0, cx, cy, x1, y1);
        ctx.strokeStyle = s.color;
        const len = Math.hypot(cx - x0, cy - y0) + Math.hypot(x1 - cx, y1 - cy), n = Math.max(1, Math.ceil(len / 1.6));
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n, u = 1 - t;
          const x = u * u * x0 + 2 * u * t * cx + t * t * x1, y = u * u * y0 + 2 * u * t * cy + t * t * y1;
          const ddx = 2 * u * (cx - x0) + 2 * t * (x1 - cx), ddy = 2 * u * (cy - y0) + 2 * t * (y1 - cy), dd = Math.hypot(ddx, ddy) || 1;
          fringe(s, x, y, -ddy / dd, ddx / dd, w, i, k);
        }
      }
      ctx.restore();
    }
    function dot(s, p) {
      const x = p.x * W, y = p.y * H, w = widthFor(s, p.p), kind = kindOf(s);
      ctx.save(); ctx.scale(DPR, DPR);
      if (s.eraser) {
        ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#000';
        ctx.beginPath(); ctx.arc(x, y, w / 2, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return;
      }
      if (kind === 'chalk') {
        ctx.fillStyle = grain(s.color); ctx.beginPath(); ctx.arc(x, y, w * 0.42, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = s.color; ctx.lineCap = 'round';
        for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2; fringe(s, x, y, Math.cos(a), Math.sin(a), w, 0, 50 + k); }
      } else {
        ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(x, y, Math.max(0.7, (kind === 'brush' ? w * 0.3 : w) / 2), 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    function render(s) {
      const P = s.pts; if (!P.length) return;
      dot(s, P[0]);
      for (let i = 1; i < P.length; i++) seg(s, P[Math.max(0, i - 2)], P[i - 1], P[i], i);
      if (P.length > 1) seg(s, P[P.length - 2], P[P.length - 1], P[P.length - 1], P.length);
    }
    function redraw() { ctx.clearRect(0, 0, canvas.width, canvas.height); for (const s of strokes) render(s); }
    function resize(w, h, dpr) {
      if (w == null) { const r = canvas.getBoundingClientRect(); if (!r.width) return; w = r.width; h = r.height; }
      W = w; H = h; DPR = dpr || Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
      grains.clear(); redraw();
    }
    if (opt.autoResize !== false) { new ResizeObserver(() => resize()).observe(canvas); resize(); }

    return {
      resize, redraw,
      get count() { return strokes.length; },
      // begin({ color, size, kind, eraser }) or begin(color, size, kind)
      begin(style, size, kind) {
        this.end(); if (replaying) return;
        const st = typeof style === 'string' ? { color: style, size, kind } : style;
        live = { color: st.color, size: st.size, kind: st.kind || 'chalk', eraser: !!st.eraser, pts: [], seed: (Math.random() * 1e9) | 0 };
        strokes.push(live);
      },
      add(x, y, p = 0.6) {
        if (!live) return;
        const P = live.pts, last = P[P.length - 1];
        if (last && Math.abs(last.x - x) < 1e-5 && Math.abs(last.y - y) < 1e-5) return; // stationary
        const pt = { x, y, p }; P.push(pt);
        if (P.length === 1) dot(live, pt); else seg(live, P[Math.max(0, P.length - 3)], P[P.length - 2], pt, P.length - 1);
      },
      end() { // finish the tail from the last midpoint to the actual last point
        if (live && live.pts.length > 1) { const P = live.pts; seg(live, P[P.length - 2], P[P.length - 1], P[P.length - 1], P.length); }
        if (live && !live.pts.length) strokes.pop();
        live = null;
      },
      undo() { this.end(); strokes.pop(); redraw(); },
      clear() { live = null; strokes.length = 0; redraw(); },
      replay() { // redraw every stroke point by point from the saved data
        if (replaying || !strokes.length) return;
        this.end(); replaying = 1;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        let si = 0, pi = 0;
        const step = () => {
          for (let n = 0; n < 5 && si < strokes.length; n++) {
            const s = strokes[si], P = s.pts;
            if (pi === 0) dot(s, P[0]); else seg(s, P[Math.max(0, pi - 2)], P[pi - 1], P[pi], pi);
            if (++pi >= P.length) { if (P.length > 1) seg(s, P[P.length - 2], P[P.length - 1], P[P.length - 1], P.length); si++; pi = 0; }
          }
          if (si < strokes.length) requestAnimationFrame(step); else replaying = 0;
        };
        requestAnimationFrame(step);
      },
      png(bg) {
        const out = document.createElement('canvas'); out.width = canvas.width; out.height = canvas.height;
        const o = out.getContext('2d'); o.fillStyle = bg; o.fillRect(0, 0, out.width, out.height); o.drawImage(canvas, 0, 0);
        return out.toDataURL('image/png');
      },
    };
  }
  window.createInk = createInk;
  window.inkRnd = rnd;
})();
