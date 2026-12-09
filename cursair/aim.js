// Borrowed from SkyShot/Web/public/js/aim.js (AimTracker, OneEuroFilter, AimCentre).
// Aim maths: line phone readings up in time, steady them, and map them to the screen.
// Ported from the Mac game's AimModel.swift. Readings are AimMac-style angles in degrees:
// az grows turning left, el grows tilting up.

/** A short timeline of one phone's readings, on the screen's clock. */
export class AimTracker {
  static glide = 0.07;

  constructor() {
    this.samples = [];        // { t, az, el }
    this.clockOffset = null;  // screen time - phone time
    this.lastOffsetArrival = 0;
    this.lastArrival = 0;
    this.arrivals = [];
    this.resumedAt = 0;
    this.report = AimTracker.emptyReport();
    this.lastPhoneTime = 0;
  }

  static emptyReport() { return { packets: 0, worstArrivalGap: 0, worstLateness: 0 }; }

  takeReport() { const r = this.report; this.report = AimTracker.emptyReport(); return r; }

  /** Seconds since the last reading arrived. */
  age(now) { return this.lastArrival === 0 ? Infinity : now - this.lastArrival; }

  justResumed(now) { return now - this.resumedAt < 0.12; }

  ingest(phoneTime, az, el, arrival) {
    if (!Number.isFinite(phoneTime) || !Number.isFinite(az) || !Number.isFinite(el)) return;
    // Clock sync: the smallest (arrival - phoneTime) seen is the least-delayed reading. A slow
    // upward relax keeps clock drift from wedging it.
    const offset = arrival - phoneTime;
    if (this.clockOffset != null && Math.abs(offset - this.clockOffset) < 5) {
      this.clockOffset = Math.min(offset, this.clockOffset + (arrival - this.lastOffsetArrival) * 0.002);
    } else {
      this.clockOffset = offset;
      this.samples = [];
    }
    if (this.lastArrival > 0) {
      this.report.packets++;
      this.report.worstArrivalGap = Math.max(this.report.worstArrivalGap, (arrival - this.lastArrival) * 1000);
      this.report.worstLateness = Math.max(this.report.worstLateness, (offset - this.clockOffset) * 1000);
      if (arrival - this.lastArrival > 0.03) this.resumedAt = arrival;
    }
    this.lastOffsetArrival = arrival;
    this.lastArrival = arrival;
    const s = { t: phoneTime + this.clockOffset, az, el };
    let i = this.samples.length;
    while (i > 0 && this.samples[i - 1].t >= s.t) i--;
    if (i < this.samples.length && Math.abs(this.samples[i].t - s.t) < 0.001) this.samples.splice(i, 1);
    this.samples.splice(i, 0, s);
    if (this.samples.length > 240) this.samples.splice(0, this.samples.length - 240);
  }

  /** A phone timestamp (a tap, say) on the screen's clock. */
  screenTime(phoneTime) { return this.clockOffset == null ? null : phoneTime + this.clockOffset; }

  /** Where it pointed at time t: interpolated, or a short glide past the newest reading. */
  sample(t) {
    const S = this.samples;
    if (!S.length) return null;
    const last = S[S.length - 1];
    if (t >= last.t) {
      if (S.length < 2) return last;
      let k = S.length - 2;
      while (k > 0 && last.t - S[k].t < 0.025) k--;
      const ref = S[k], h = last.t - ref.t;
      if (h <= 0.001) return last;
      const ahead = Math.min(t - last.t, 0.25);
      const f = AimTracker.glide * (1 - Math.exp(-ahead / AimTracker.glide)) / h;
      return { t, az: last.az + (last.az - ref.az) * f, el: last.el + (last.el - ref.el) * f };
    }
    if (t <= S[0].t) return S[0];
    let lo = 0, hi = S.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (S[mid].t <= t) lo = mid; else hi = mid; }
    const a = S[lo], b = S[hi], al = (t - a.t) / Math.max(b.t - a.t, 1e-6);
    return { t, az: a.az + (b.az - a.az) * al, el: a.el + (b.el - a.el) * al };
  }

  /** Average over a window, so hand tremor evens out when centring. */
  mean(start, end) {
    const picked = this.samples.filter((s) => s.t >= start && s.t <= end);
    if (!picked.length) return this.sample(end);
    return { t: end, az: picked.reduce((a, s) => a + s.az, 0) / picked.length, el: picked.reduce((a, s) => a + s.el, 0) / picked.length };
  }
}

/** One-euro filter on a 2-D value: steady when the hand is nearly still, quick on a swing. */
export class OneEuroFilter {
  constructor(minCutoff, beta) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.derivativeCutoff = 2;
    this.reset();
  }
  reset() { this.value = null; this.vx = 0; this.vy = 0; this.lastTime = 0; }
  static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(x, y, t) {
    if (!this.value || t <= this.lastTime || t - this.lastTime >= 0.25) {
      this.value = { x, y }; this.vx = 0; this.vy = 0; this.lastTime = t;
      return { x, y };
    }
    const dt = t - this.lastTime;
    this.lastTime = t;
    const ad = OneEuroFilter.alpha(this.derivativeCutoff, dt);
    this.vx += ((x - this.value.x) / dt - this.vx) * ad;
    this.vy += ((y - this.value.y) / dt - this.vy) * ad;
    const a = OneEuroFilter.alpha(this.minCutoff + this.beta * Math.hypot(this.vx, this.vy), dt);
    this.value = { x: this.value.x + (x - this.value.x) * a, y: this.value.y + (y - this.value.y) * a };
    return this.value;
  }
}

const wrap = (d) => { d %= 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; };

/**
 * AimMac's laser-pointer model (https://github.com/Coolerwave/AimMac, MIT licence): aim at the
 * middle of the screen once; from then on the screen is a wall at the distance where turning
 * `range` degrees reaches its left or right edge.
 */
export class AimCentre {
  /** Degrees of turn from the centre of the screen to its edge. */
  static range = 24;

  constructor(s) { this.az0 = s.az; this.el0 = s.el; }
  recentre(s) { this.az0 = s.az; this.el0 = s.el; }

  /** Degrees right of and above the centre. */
  offset(s) { return { x: -wrap(s.az - this.az0), y: s.el - this.el0 }; }

  /** Degrees right/up of centre -> point in a w x h scene (y up). */
  static project(deg, w, h) {
    const r = Math.max(5, Math.min(80, AimCentre.range)) * Math.PI / 180;
    const d = w / 2 / Math.tan(r);
    const ax = Math.max(-80, Math.min(80, deg.x)) * Math.PI / 180, ay = Math.max(-80, Math.min(80, deg.y)) * Math.PI / 180;
    return { x: w / 2 + d * Math.tan(ax), y: h / 2 + d * Math.tan(ay) };
  }
}
