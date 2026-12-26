import React, { useEffect, useLayoutEffect, useRef, useState, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { createPortal, flushSync } from "react-dom";
import {
  motion,
  AnimatePresence,
  useMotionValue,
  useSpring,
  useTransform,
  useMotionTemplate,
  useReducedMotion,
  animate,
  useScroll,
  useMotionValueEvent,
} from "framer-motion";
import { interpolate as flubberInterp } from "flubber";
import G3 from "./glyphs3.json";
import SIZES from "./photo-sizes.json";   // [width, height] of img/00–10.jpg, so photo tiles reserve their exact shape before loading
import Lenis from "lenis";
import { LogoMarquee } from "./logos.jsx";

// touch screens: scroll lives inside #root (height: 100dvh, overflow-y: auto) while html/body stay locked, so
// Chrome/Safari toolbars never collapse or expand mid-scroll. Desktop keeps window + Lenis untouched.
const TOUCH = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
if (typeof window !== "undefined" && TOUCH) {
  let w = innerWidth;
  addEventListener("resize", (e) => { if (!e.isTrusted) return; if (innerWidth === w) e.stopImmediatePropagation(); else w = innerWidth; }, true);
}
const rootEl = () => (typeof document !== "undefined" ? document.getElementById("root") : null);
const scrollHost = () => (TOUCH ? rootEl() || window : window);
const getY = () => (TOUCH ? (rootEl()?.scrollTop || 0) : window.scrollY);
const setY = (y) => { if (TOUCH) { const r = rootEl(); if (r) r.scrollTop = y; } else window.scrollTo(0, y); };
const maxScrollY = () => {
  if (TOUCH) { const r = rootEl(); return r ? Math.max(0, r.scrollHeight - r.clientHeight) : 0; }
  return Math.max(0, document.documentElement.scrollHeight - innerHeight);
};
const vpH = () => (TOUCH ? (rootEl()?.clientHeight || document.documentElement.clientHeight) : innerHeight);
// scroll-linked progress stays 1:1 on touch too (no trailing spring behind the finger or Work's exit)
function useTouchSoft(mv) { return mv; }

// Apple Fluid Interfaces (WWDC 2018) helpers for touch scrolling:
// exponential momentum projection (d = 0.998 = UIScrollView.DecelerationRate.normal) + progressive rubber-banding
const appleProject = (vPxPerSec, d = 0.998) => (vPxPerSec / 1000) * d / (1 - d);
const appleRubber = (over, dim, c = 0.55) => (over * dim * c) / (dim + c * Math.abs(over));
// single interruptible animation handle for touch glides (both gesture springs and clicked nav trips)
const touchAnim = { ctl: null };
const stopTouchAnim = () => { if (touchAnim.ctl) { touchAnim.ctl.stop(); touchAnim.ctl = null; } };

// smooth scrolling for desktop (wheel only). Touch uses #root + Apple spring physics (no Lenis).
const wheelGate = { fn: null };   // App installs the one-stop-per-flick hold here (it needs the page geometry)
const footerCtl = { lift: null, up: false };   // up: the word is lifting (FallLetter eases each letter off its spot)
const lenis = typeof window !== "undefined" && !TOUCH ? new Lenis({
  autoRaf: true, lerp: 0.09,
  virtualScroll: (data) => !(data.event.shiftKey || Math.abs(data.deltaX) > Math.abs(data.deltaY)) && (wheelGate.fn ? wheelGate.fn(data) : true),
}) : null;
if (typeof history !== "undefined") history.scrollRestoration = "manual";   // the app places the scroll itself on every page change
// ONE glide for every in-page trip (site principle, decided with RV): scrolled or clicked, landing ↔ Work ↔ About ↔
// footer, the nav jumps and back to top all take the same unhurried 1.8s (3s felt slow, 1.1–1.6s felt rushed).
// The curve is the detail-page glide's S (cubic-bezier .65,0,.35,1: build, rush, soft settle) with a small steady lead
// mixed in, so it moves on the very first frame instead of pausing before the build.
const bezier = (x1, y1, x2, y2) => {
  const c = (a, b, t) => 3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t;
  const dc = (a, b, t) => 3 * a * (1 - t) * (1 - t) + 6 * (b - a) * t * (1 - t) + 3 * (1 - b) * t * t;
  return (x) => {
    if (x <= 0) return 0; if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) { const d = dc(x1, x2, t); if (Math.abs(d) < 1e-6) break; t -= (c(x1, x2, t) - x) / d; t = Math.min(1, Math.max(0, t)); }
    return c(y1, y2, t);
  };
};
const pageS = bezier(0.65, 0, 0.35, 1);
const LEAD = 0.18;   // share of steady motion mixed in: starts at ~0.2x the average speed, no dead pause
const GLIDE_S = 1.8, OPEN_S = GLIDE_S;
const openEase = (t) => (1 - LEAD) * pageS(t) + LEAD * t, glideEase = openEase;
// touch: the glide starts at the finger's speed (s0: start speed as a multiple of the average) and settles softly.
// A cubic from 0 to 1 that leaves at s0 and arrives at rest: a gentle swipe gets an S like the rest, a fast flick
// carries straight on and slows into place. Never overshoots (s0 is kept to 3 or less).
const openEaseFrom = (s0) => { const m = Math.min(3, s0); return (t) => (3 - 2 * t) * t * t + m * t * (1 - t) * (1 - t); };
// a clicked trip is never second-guessed by the scroll settle: `clickGlide.on` holds it off until the glide lands
// (or the visitor scrolls / touches, which takes over)
const clickGlide = { on: false };
// phones used to snap natively (html.snap); that's gone (it re-snapped, a jump, whenever a toolbar moved the screen,
// and its settle was rushed). The glides still clear the class in case an old page state carries it.
const snapOff = () => { if (TOUCH) document.documentElement.classList.remove("snap"); };
const touchScrollTo = (y, dur, ease) => {
  stopTouchAnim();
  const target = Math.max(0, Math.min(maxScrollY(), typeof y === "number" ? y : 0));
  const from = getY();
  if (Math.abs(target - from) < 1) { setY(target); clickGlide.on = false; return; }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  clickGlide.on = true;
  touchAnim.ctl = animate(from, target, {
    duration: reduced ? 0.2 : dur,
    ease: reduced ? [0.23, 1, 0.32, 1] : ease,
    onUpdate: (v) => setY(v),
    onComplete: () => { setY(target); touchAnim.ctl = null; clickGlide.on = false; },
  });
};
const glideTo = (y) => {
  if (TOUCH) return touchScrollTo(y, OPEN_S, openEase);
  if (!lenis) return scrollTo({ top: y, behavior: "smooth" });
  clickGlide.on = true; snapOff();
  lenis.scrollTo(y, { duration: OPEN_S, easing: openEase, onComplete: () => { clickGlide.on = false; } });
};
// where About rests: its content (.about-inner) in full view, centred in the screen below the nav. About runs a little
// taller than a laptop screen with its padding, so resting at its very top cut off the last row (RV: "About should not
// be cut off when it's in view"). Never above About's top, never past where the footer starts to show; if the content
// itself is taller than the screen, its top sits just under the nav and the rest is read by scrolling.
const NAV_BAND = 64;
function aboutRest() {
  const ab = document.getElementById("about"); if (!ab) return null;
  const curY = getY();
  const a = ab.getBoundingClientRect().top + curY, c = (ab.querySelector(".about-inner") || ab).getBoundingClientRect();
  const ft = document.getElementById("contact"), endA = (ft ? ft.getBoundingClientRect().top + curY : maxScrollY() + vpH()) - vpH();
  // where the content sits at rest, not where its scroll-linked slide-in has it right now
  const inner = ab.querySelector(".about-inner"), m = inner && getComputedStyle(inner).transform;
  const slide = m && m !== "none" ? new DOMMatrixReadOnly(m).m42 : 0;
  const cTop = c.top + curY - slide, free = vpH() - NAV_BAND - c.height;
  // taller than the screen (phones): its top rests just below the nav's shade, so the ABOUT label shows and the shade
  // never lays a dark band across the portrait
  const shade = document.querySelector(".nav-shade")?.offsetHeight || NAV_BAND;
  const y = free < 0 ? cTop - shade : cTop - NAV_BAND - free / 2;
  // (it may rest a touch before its own top: Work has fully faded by then, and on phones that's what keeps the label
  // clear of the nav's shade)
  return Math.round(Math.max(a - vpH() * 0.1, Math.min(endA, y)));
}
// the photo opening into Work from a click, and the click back up to the landing (the same trip both ways): it answers on the first frame and spends its time slowing into place
// (RV: the 1.8s S felt too slow from a click — its gentle start read as a pause). 1.3s, no slow start.
const openS = bezier(0.22, 0.12, 0.12, 1), OPEN_CLICK_S = 1.3;
const openWorkTo = (y) => {
  if (TOUCH) return touchScrollTo(y, OPEN_CLICK_S, openS);
  if (!lenis) return scrollTo({ top: y, behavior: "smooth" });
  clickGlide.on = true; snapOff();
  lenis.scrollTo(y, { duration: OPEN_CLICK_S, easing: openS, onComplete: () => { clickGlide.on = false; } });
};
// the nav links (WORK / ABOUT / CONTACT) and the footer's back-to-top ride the same 1.8s glide as the clicks
const smoothTo = (target) => {
  if (TOUCH) return touchScrollTo(target, GLIDE_S, glideEase);
  if (!lenis) return scrollTo({ top: typeof target === "number" ? target : 0, behavior: "smooth" });
  clickGlide.on = true; snapOff();
  lenis.scrollTo(target, { duration: GLIDE_S, easing: glideEase, onComplete: () => { clickGlide.on = false; } });
};

/* ---------- shared pointer bus (no re-renders) ---------- */
const listeners = new Set();
function emit(x, y) { listeners.forEach((fn) => fn(x, y)); }
function useBus(fn, deps) {
  useEffect(() => { listeners.add(fn); return () => listeners.delete(fn); }, deps);
}

/* ---------- shared easings & UI helpers ---------- */
const EASE_OUT = [0.23, 1, 0.32, 1];
const EASE_IO = [0.65, 0, 0.35, 1];
// pause background intervals when the tab is hidden so timers never queue up
function useVisibleInterval(fn, ms) {
  const cb = useRef(fn); cb.current = fn;
  useEffect(() => {
    let id = 0;
    const sync = () => { clearInterval(id); id = 0; if (!document.hidden) id = setInterval(() => cb.current(), ms); };
    sync(); document.addEventListener("visibilitychange", sync);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", sync); };
  }, [ms]);
}
// focus trap + restore for modal overlays (mobile menu, photo lightbox)
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';
const SOCIALS = [
  {
    name: "LinkedIn",
    href: "https://www.linkedin.com/in/vigneshravichandhran/",
    label: "Vignesh Ravichandran on LinkedIn",
    svg: <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0z"/></svg>,
  },
  {
    name: "X",
    href: "https://x.com/Vignesh_rav",
    label: "Vignesh Ravichandran on X",
    svg: <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>,
  },
  {
    name: "Instagram",
    href: "https://www.instagram.com/vignesh_labs/",
    label: "Vignesh Labs on Instagram",
    svg: <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5.2"/><circle cx="12" cy="12" r="4.3"/><circle cx="17.4" cy="6.6" r="1.05" fill="currentColor" stroke="none"/></svg>,
  },
  {
    name: "YouTube",
    href: "https://www.youtube.com/@VigneshLabs",
    label: "Vignesh Labs on YouTube",
    svg: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31.4 31.4 0 0 0 0 12a31.4 31.4 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31.4 31.4 0 0 0 24 12a31.4 31.4 0 0 0-.5-5.8ZM9.6 15.6V8.4l6.3 3.6-6.3 3.6Z"/></svg>,
  },
];
function SocialIcons({ className = "" }) {
  const [tip, setTip] = useState({ name: "", on: false, instant: false, x: "50%" });
  const tipTimer = useRef(0);
  useEffect(() => () => clearTimeout(tipTimer.current), []);
  const enter = (name, e) => {
    if (e.pointerType !== "mouse") return;
    const btn = e.currentTarget, row = btn.closest(".social-row");
    const br = btn.getBoundingClientRect(), rr = row?.getBoundingClientRect();
    const x = rr ? `${(br.left + br.width / 2 - rr.left).toFixed(1)}px` : "50%";
    clearTimeout(tipTimer.current);
    setTip((cur) => {
      if (cur.on) return { name, on: true, instant: true, x };
      tipTimer.current = setTimeout(() => setTip({ name, on: true, instant: false, x }), 120);
      return { ...cur, name, x, instant: false };
    });
  };
  const leave = () => { clearTimeout(tipTimer.current); setTip((cur) => ({ ...cur, on: false, instant: false })); };
  return (
    <span className={`social-row ${className}`.trim()} onPointerLeave={leave}>
      {SOCIALS.map((s) => (
        <a key={s.name} className="foot-in" href={s.href} target="_blank" rel="noopener noreferrer" aria-label={s.label} onPointerEnter={(e) => enter(s.name, e)}>
          {s.svg}
        </a>
      ))}
      <span className="hover-tip social-tip" data-on={tip.on} data-instant={tip.instant} style={{ "--tx": tip.x }} aria-hidden="true">{tip.name}</span>
    </span>
  );
}
// Perth's local time in plain 12-hour form ("9:41 PM"), ticking on the minute (RV: "normal time format", was "(GMT+8)")
const perthFmt = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Perth", hour: "numeric", minute: "2-digit", hour12: true });
function PerthTime() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let t; const tick = () => { setNow(new Date()); t = setTimeout(tick, 60000 - (Date.now() % 60000) + 50); };
    t = setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
    return () => clearTimeout(t);
  }, []);
  return <time>{perthFmt.format(now).replace(/\s?(am|pm)$/i, (m) => " " + m.trim().toUpperCase())}</time>;
}

function useFocusTrap(active, ref, focusSelf = false) {
  useEffect(() => {
    if (!active) return;
    const prev = document.activeElement, el = ref.current;
    if (el) { const target = focusSelf ? el : (el.querySelector(FOCUSABLE) || el); target.focus?.({ preventScroll: true }); }
    const onKey = (e) => {
      if (e.key !== "Tab" || !el) return;
      const items = [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !el.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    addEventListener("keydown", onKey);
    return () => { removeEventListener("keydown", onKey); prev?.focus?.({ preventScroll: true }); };
  }, [active]);
}
// click-to-copy email with in-place morphing "Copied" confirmation (Cmd/Ctrl-click still opens mailto:)
function CopyEmail({ className = "", addr = "drvigneshravichandhran@gmail.com" }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const ok = () => { setCopied(true); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(false), 1800); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(addr).then(ok, () => { window.location.href = `mailto:${addr}`; });
    else {
      try { const ta = document.createElement("textarea"); ta.value = addr; ta.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); ok(); }
      catch { window.location.href = `mailto:${addr}`; }
    }
  };
  return (
    <a className={`copy-mail ${className}`.trim()} href={`mailto:${addr}`} onClick={copy} data-copied={copied}>
      <span className="cm-addr">{addr}</span>
      <span className="cm-done" aria-hidden="true">Copied</span>
      <span className="hover-tip cm-tip" aria-hidden="true">Copy email</span>
      <span className="sr-only" aria-live="polite">{copied ? "Email copied to clipboard" : ""}</span>
    </a>
  );
}

/* ---------- photos ---------- */
import i0 from "../img/00.jpg"; import i1 from "../img/01.jpg"; import i2 from "../img/02.jpg";
import i3 from "../img/03.jpg"; import i4 from "../img/04.jpg"; import i5 from "../img/05.jpg";
import i6 from "../img/06.jpg"; import i7 from "../img/07.jpg"; import i8 from "../img/08.jpg";
import i9 from "../img/09.jpg"; import i10 from "../img/10.jpg";
import portraitFull from "../img/portrait.jpg";
import cursairFull from "../img/cursair.jpg";
import moodFull from "../img/match-the-mood.jpg";
// phone-sized copies (soft-local.py): 1200px is sharp on a 3x iPhone at a fraction of the 2400px download
import portraitM from "../img/m/portrait.jpg";
import cursairM from "../img/m/cursair.jpg";
import moodM from "../img/m/match-the-mood.jpg";
import mood3x4 from "../img/m/match-the-mood-3x4.jpg";
// phones: each Work cover re-laid as a tall 9:16 picture (same artwork, nothing cropped away) so Work fills the screen
import TALL_MAP from "./tall.json";   // where each original cover sits inside its tall one
import tlMood from "../img/tall/match-the-mood.jpg"; import tlCursair from "../img/tall/cursair.jpg"; import tlTara from "../img/tall/tara.jpg";
import tlNyc from "../img/tall/nyc-and-back.jpg"; import tlAward from "../img/tall/award-school.jpg"; import tlAlgo from "../img/tall/algorithm-and-blues.jpg";
import tlDream from "../img/tall/project-09.jpg"; import tlPhoto from "../img/tall/photography.jpg";
const TALL = { "match-the-mood": tlMood, cursair: tlCursair, tara: tlTara, "nyc-and-back": tlNyc, "award-school": tlAward, "algorithm-and-blues": tlAlgo, "project-09": tlDream, photography: tlPhoto };
// the blurred backdrops for same-site pictures, made ahead (soft-local.py): blurred + saturated, no CSS filter needed
import sCursair from "../img/soft/cursair.png"; import sMood from "../img/soft/match-the-mood.png";
import sf0 from "../img/soft/foot-00.png"; import sf1 from "../img/soft/foot-01.png"; import sf2 from "../img/soft/foot-02.png";
import sf3 from "../img/soft/foot-03.png"; import sf4 from "../img/soft/foot-04.png"; import sf5 from "../img/soft/foot-05.png";
import sf6 from "../img/soft/foot-06.png"; import sf7 from "../img/soft/foot-07.png"; import sf8 from "../img/soft/foot-08.png";
import sf9 from "../img/soft/foot-09.png";
const SMALL_SCREEN = typeof innerWidth === "number" && innerWidth <= 1100;   // phones + tablets: 1200px copies
const portrait = SMALL_SCREEN ? portraitM : portraitFull;
const cursairCover = SMALL_SCREEN ? cursairM : cursairFull;
const moodCover = SMALL_SCREEN ? moodM : moodFull;
const PHOTOS = [i0, i1, i2, i3, i4, i5, i6, i7, i8, i9, i10];
// 900px copies for the photography tiles (the full-size photo loads only in the lightbox)
import t0 from "../img/tile/00.jpg"; import t1 from "../img/tile/01.jpg"; import t2 from "../img/tile/02.jpg"; import t3 from "../img/tile/03.jpg";
import t4 from "../img/tile/04.jpg"; import t5 from "../img/tile/05.jpg"; import t6 from "../img/tile/06.jpg"; import t7 from "../img/tile/07.jpg";
import t8 from "../img/tile/08.jpg"; import t9 from "../img/tile/09.jpg"; import t10 from "../img/tile/10.jpg";
import SANITY from "./sanity.json";   // Work projects from Sanity, fetched at build time (sanity-fetch.js); null until something is published
const TILES = [t0, t1, t2, t3, t4, t5, t6, t7, t8, t9, t10];
// 20 evenly spaced photos from the Photography page in Sanity, cropped 3:4 portrait for the Landing cursor trail
const TRAIL_IMAGES = (() => {
  const list = SANITY?.projects?.find((p) => p.slug === "photography")?.photos || [];
  if (!list.length) return TILES;
  const count = Math.min(20, list.length);
  const picked = [];
  for (let i = 0; i < count; i++) {
    const url = list[Math.floor((i * list.length) / count)]?.asset?.url;
    if (url) picked.push(`${url.split("?")[0]}?w=480&h=640&fit=crop&auto=format&q=82`);
  }
  return picked.length ? picked : TILES;
})();
const LOCAL_SOFT = new Map([[cursairCover + "|1.3", sCursair], [moodCover + "|1.3", sMood], [mood3x4 + "|1.3", sMood],
  ...[sf0, sf1, sf2, sf3, sf4, sf5, sf6, sf7, sf8, sf9].map((u, i) => [TILES[i] + "|1.9", u])]);

/* ---------- start state: one framed photo between the two lines, cycling ---------- */
// frame size relative to the full work card. Phones: a bigger window (half the screen wide, like the reference the
// user gave), read once at load
const HERO_S = typeof matchMedia === "function" && matchMedia("(max-width: 700px)").matches ? 0.69 : 0.42;
// On phones, Work cards are 3:4 portrait while the calm Landing window stays a tight 3:2 landscape between Vignesh / Ravichandran:
// height share = HERO_S * (2/3) / (4/3) = HERO_S * 0.5, so the window unfolds smoothly taller (3:2 → 3:4) into Work with zero distortion
const HERO_H = typeof matchMedia === "function" && matchMedia("(max-width: 700px)").matches ? HERO_S * 0.5 : HERO_S;
const HERO_ZOOM = 1.15;  // photo starts at 115% inside the frame
// the intro, played once on a fresh visit to the home page: the name, small and dim with its lines together, is the
// loader (a white fill sweeps across it as the fonts and first photo arrive); then one eased reveal carries the rest
// in together: the lines part and grow, the window opens between them, the corners and tagline fade up
const INTRO_S = 0.62;              // the name's size while loading, as a share of its resting size
const INTRO_REVEAL_S = 2;
const INTRO_EASE = [0.25, 0.9, 0.3, 1];   // leaves at the sweep's own speed, then slows into place
let introPlayed = false;
// phones, full screen: ONE picture from the landing tile to the whole screen. The tall cover is the old cover with its edges
// extended, so at rest it is placed to show exactly the tile's old crop (cover-fit in the 3:4 card, 115%; Award School 190%),
// and opening only moves and resizes that same picture with the window. No second image, no crossfade.
const heroSrcFull = (w) => w.tallSrc;
function FullSlide({ k, ...rest }) { const w = WORK[k]; return w.tallSrc && TALL_MAP[w.slug] ? <TallSlide w={w} {...rest} /> : <PlainSlide w={w} {...rest} />; }
// a project with no tall cover yet (newly published in Sanity): its own cover, cropped to the screen, opening the same way
function PlainSlide({ w, open, full: { W, H, bw, bh } }) {
  const scale = useTransform(open, (o) => lerp(Math.max(bw / W, bh / H) * HERO_ZOOM, 1, fullS(o)));
  return <motion.img src={w.mobileCardSrc || w.src} alt="" draggable="false" style={{ scale }} />;
}
function TallSlide({ w, open, full }) {
  const { r, f = [r[0] + r[2] / 2, r[1] + r[3] / 2] } = TALL_MAP[w.slug], { W, H, bw, bh } = full;
  const e = Math.max(W / 1080, H / 2340), aw = w.slug === "award-school";
  const z = (Math.max(bw, bh * (r[2] / r[3])) * HERO_ZOOM * (aw ? 1.9 : 1)) / r[2];   // px on screen per px of the tall cover, at rest
  // every cover has the point its tile looks at (the original's middle; NYC: the middle between the two people) on its own middle line, so x0 and x1 share one axis: the picture only scales, never slides
  const x0 = W / 2 - f[0] * z, y0 = H / 2 - f[1] * z - (aw ? 0.056 * bh * HERO_ZOOM : 0);
  const x1 = W / 2 - 540 * e, y1 = H / 2 - 1170 * e;
  const s = useTransform(open, fullS);
  const x = useTransform(s, [0, 1], [x0, x1]), y = useTransform(s, [0, 1], [y0, y1]), scale = useTransform(s, [0, 1], [z / e, 1]);
  return <motion.img src={heroSrcFull(w)} alt="" draggable="false"
    style={{ x, y, scale, transformOrigin: "0 0", right: "auto", bottom: "auto", width: 1080 * e, height: 2340 * e, maxWidth: "none" }} />;
}
function HeroFrame({ scale, opacity, y, win, open, frozen, onShow, mobile, full, current }) {
  // cycle the Work covers (same order as the work row) until the visitor starts scrolling. Pauses when the tab is hidden.
  const [[n, prev], setPair] = useState([0, null]);
  const reduce = useReducedMotion();
  const srcOf = (k) => (full && heroSrcFull(WORK[k])) || (mobile && WORK[k].mobileCardSrc) || WORK[k].src;
  const slide = (k) => <FullSlide k={k} open={open} full={full} />;
  const awIdx = useMemo(() => WORK.findIndex((w) => w.slug === "award-school"), []);
  const awT = (o) => { const t = clamp01((o - 0.08) / 0.82); return t * t * (3 - 2 * t); };
  const awScale = useTransform(open, (o) => (reduce ? (o < 0.5 ? 1.9 : 1) : lerp(1.9, 1, awT(o))));
  const awY = useTransform(open, (o) => (reduce ? (o < 0.5 ? "-5.6%" : "0%") : `${lerp(-5.6, 0, awT(o)).toFixed(3)}%`));
  const awStyle = { scale: awScale, y: awY };
  useEffect(() => {
    if (frozen) return;
    let stop = false, t = 0;
    const arm = () => {
      clearTimeout(t);
      if (stop || document.hidden) return;
      const next = (n + 1) % WORK.length;
      const wait = new Promise((r) => (t = setTimeout(r, 1500)));
      Promise.all([wait, decodeImg(srcOf(next))]).then(() => { if (!stop && !document.hidden) setPair([next, n]); });
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => { stop = true; clearTimeout(t); document.removeEventListener("visibilitychange", arm); };
  }, [frozen, n, mobile]);
  useEffect(() => { onShow(n); }, [n]);
  // phones: swiping to another project swaps the hidden frame to it too, so scrolling back closes the picture on screen, never a different one
  useEffect(() => { if (full && frozen) setPair((pr) => (pr[0] === current ? pr : [current, null])); }, [current]);
  return (
    <motion.div className="hero-frame" style={{ scale, opacity, y }} aria-hidden="true">
      {/* the window: a rounded box scaled to the visible share while the photo inside is counter-scaled, so the photo
          stays put and only the box's edges move. Looks the same as clipping, but runs on the GPU (Safari redrew the
          whole photo every frame for an animated clip-path: the lag opening and closing Work) */}
      <motion.div className="hero-clip" style={{ scaleX: win.sx, scaleY: win.sy, borderRadius: win.r }}>
      <motion.div className="hero-inner" style={{ scaleX: win.ix, scaleY: win.iy }}>
        {prev != null && (
          <motion.div key={`p${prev}`} className="hero-slide" style={prev === awIdx && !full ? awStyle : undefined}>
            {full ? slide(prev) : <img src={srcOf(prev)} alt="" draggable="false" />}
          </motion.div>
        )}
        <motion.div key={`s${n}`} className="hero-slide" style={n === awIdx && !full ? awStyle : undefined}>
          {full ? <motion.div key={n} className="hero-slide" initial={prev == null ? false : reduce ? { opacity: 0 } : { opacity: 0, scale: 1.06 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: reduce ? 0.35 : 0.75, ease: EASE_OUT }}>{slide(n)}</motion.div> :
          <motion.img key={n} src={srcOf(n)} alt="" draggable="false"
            initial={prev == null ? false : reduce ? { opacity: 0 } : { opacity: 0, scale: 1.06 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: reduce ? 0.35 : 0.75, ease: EASE_OUT }} />}
        </motion.div>
      </motion.div>
      </motion.div>
    </motion.div>
  );
}

/* ---------- image trail ---------- */
// the trail's first design (its smoothness was the point): each image springs in from a little behind the cursor,
// drifting forward as it grows from 40%, holds briefly, then fades out softly. Kept from later rounds: every image the
// same 245×170 box (photo fitted inside, not cropped), one every ~120px of travel, smaller on narrow screens.
// 3:4 portrait trail box, ~10% smaller than the previous 245×170 box (162×216 = exact 3:4), one every ~120px of travel
const TRAIL_W = 162, TRAIL_H = 216, TRAIL_STEP = 120, TRAIL_LIFE = 900;
function Trail({ images }) {
  const [items, setItems] = useState([]);
  const last = useRef({ x: null, y: null });
  const idx = useRef(0);
  const reduce = useReducedMotion();

  useBus((x, y) => {
    const l = last.current;
    if (x < -999) { l.x = null; return; }   // paused: the trail picks up fresh (no jump) when the cursor comes back
    const k = Math.min(1, Math.max(0.55, innerWidth / 1343));   // phones/tablets keep a readable image (~135px wide), not a thumbnail
    if (l.x !== null && Math.hypot(x - l.x, y - l.y) < TRAIL_STEP * k) return;   // the first move drops one at once
    const dx = l.x === null ? 0 : x - l.x, dy = l.y === null ? 0 : y - l.y;
    l.x = x; l.y = y;
    // only images already downloaded and decoded: a fresh one would vanish before it arrived (Safari, slow networks)
    let src = null;
    for (let n = 0; n < images.length && !src; n++) { const c = images[idx.current++ % images.length]; if (trailReady.has(c)) src = c; }
    if (!src) return;
    const id = Math.random().toString(36).slice(2);
    setItems((s) => [...s.slice(-14), { id, x, y, src, w: TRAIL_W * k, h: TRAIL_H * k, fx: -dx * 0.25, fy: -dy * 0.25 }]);
    setTimeout(() => setItems((s) => s.filter((it) => it.id !== id)), TRAIL_LIFE);
  }, [images]);

  return (
    <div className="trail" aria-hidden="true">
      <AnimatePresence>
        {items.map((it) => (
          <motion.img
            key={it.id} src={it.src} alt=""
            draggable={false}
            // centred with margins so the spring animates plain numbers: Safari can't keep calc(-50% + Npx) strings on the GPU
            style={{ left: it.x, top: it.y, width: it.w, height: it.h, marginLeft: -it.w / 2, marginTop: -it.h / 2 }}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.4, x: it.fx, y: it.fy }}
            animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.92, transition: { duration: 0.4, ease: [0.4, 0, 0.2, 1] } }}
            transition={{ type: "spring", stiffness: 260, damping: 24, mass: 0.6 }}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}

/* ---------- name: sans → mixed typefaces, all white ---------- */
const bboxOf = (d) => {
  const n = d.match(/-?\d+(\.\d+)?/g).map(Number);
  let x1 = 1e9, y1 = 1e9, x2 = -1e9, y2 = -1e9;
  for (let i = 0; i + 1 < n.length; i += 2) { x1 = Math.min(x1, n[i]); x2 = Math.max(x2, n[i]); y1 = Math.min(y1, n[i + 1]); y2 = Math.max(y2, n[i + 1]); }
  return { x1, y1, x2, y2, area: (x2 - x1) * (y2 - y1), cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
};
const dot = (b) => `M${b.cx - 0.5} ${b.cy - 0.5}L${b.cx + 0.5} ${b.cy - 0.5}L${b.cx + 0.5} ${b.cy + 0.5}L${b.cx - 0.5} ${b.cy + 0.5}Z`;
// biggest contour ↔ biggest; holes paired by nearest centre; leftovers grow from / shrink to a point
function makeMorph(aRings, bRings) {
  const prep = (rs) => rs.map((d) => ({ d, b: bboxOf(d) })).sort((p, q) => q.b.area - p.b.area);
  const A = prep(aRings), B = prep(bRings), pairs = [];
  if (A.length && B.length) pairs.push([A.shift(), B.shift()]);
  while (A.length && B.length) {
    const a = A.shift(); let bi = 0, best = 1e12;
    B.forEach((b, i) => { const d = (a.b.cx - b.b.cx) ** 2 + (a.b.cy - b.b.cy) ** 2; if (d < best) { best = d; bi = i; } });
    pairs.push([a, B.splice(bi, 1)[0]]);
  }
  A.forEach((a) => pairs.push([a, { d: dot(a.b) }]));
  B.forEach((b) => pairs.push([{ d: dot(b.b) }, b]));
  // performance: outlines are resampled at ~20 units (≈3px on screen, invisible) and written with 1 decimal. The old
  // 4-unit / full-precision version made ~45 KB of path data per letter per frame (850 KB for the name) — the lag.
  const fns = pairs.map(([a, b]) => flubberInterp(a.d, b.d, { maxSegmentLength: 20, string: false }));
  // flubber winds every ring the same way, which fills letter counters (the hole in O, A, e…). Keep each ring's
  // original direction so holes stay holes under the nonzero fill rule.
  const area = (pts) => { let s = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += (pts[j][0] - pts[i][0]) * (pts[j][1] + pts[i][1]); return s; };
  const ringArea = (d) => { const n = d.match(/-?\d+(\.\d+)?/g).map(Number), p = []; for (let i = 0; i + 1 < n.length; i += 2) p.push([n[i], n[i + 1]]); return area(p); };
  const signs = pairs.map(([a, b]) => Math.sign(a.b ? ringArea(a.d) : ringArea(b.d)) || 1);   // the real ring decides (not a placeholder dot)
  const ring = (pts, sign) => {
    const rev = Math.sign(area(pts)) !== sign;
    let d = "M";
    for (let k = 0; k < pts.length; k++) { const p = pts[rev ? pts.length - 1 - k : k]; d += (k ? "L" : "") + p[0].toFixed(1) + " " + p[1].toFixed(1); }
    return d + "Z";
  };
  return (t) => { let d = ""; for (let k = 0; k < fns.length; k++) d += ring(fns[k](t), signs[k]); return d; };
}

/* small hand-drawn tick marks beside the scribbled letters (letter-box units, -1..1) */
const TICKS = {
  g: [{ p: [[0.5, -0.95], [0.56, -1.12], [0.6, -1.28]], w: 0.55 }, { p: [[0.68, -0.92], [0.74, -1.08], [0.78, -1.24]], w: 0.55 }],
  d: [{ p: [[0.42, -0.98], [0.47, -1.14], [0.5, -1.3]], w: 0.55 }, { p: [[0.6, -0.96], [0.65, -1.12], [0.68, -1.27]], w: 0.55 }],
  R: [{ p: [[-0.98, -0.72], [-0.86, -0.82], [-0.7, -0.9]], w: 0.5 }, { p: [[-1.06, 0.98], [-0.9, 1.0], [-0.72, 0.99]], w: 0.55 }, { p: [[-0.94, 0.9], [-0.92, 1.0], [-0.9, 1.1]], w: 0.45 }],
};
function centreline(P) {
  const out = [];
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || P[i + 1];
    for (let k = 0; k < 14; k++) {
      const t = k / 14, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((d) => 0.5 * (2 * p1[d] + (-p0[d] + p2[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2 + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * t3)));
    }
  }
  out.push(P[P.length - 1]); return out;
}
function brushPath(P, wk) {
  const c = centreline(P), N = c.length, W = 10 * wk, L = [], R = [];
  for (let i = 0; i < N; i++) {
    const a = c[Math.max(0, i - 1)], b = c[Math.min(N - 1, i + 1)];
    let nx = -(b[1] - a[1]), ny = b[0] - a[0]; const len = Math.hypot(nx, ny) || 1; nx /= len; ny /= len;
    const w = W * Math.pow(Math.sin(Math.PI * (i / (N - 1))), 0.6) + 1.5;
    L.push(`${(c[i][0] + nx * w).toFixed(1)} ${(c[i][1] + ny * w).toFixed(1)}`);
    R.push(`${(c[i][0] - nx * w).toFixed(1)} ${(c[i][1] - ny * w).toFixed(1)}`);
  }
  return `M${L.join("L")}L${R.reverse().join("L")}Z`;
}
function tickVariants(ch, rings) {
  const gb = bboxOf(rings.join("")), hw = (gb.x2 - gb.x1) / 2, hh = (gb.y2 - gb.y1) / 2;
  return [0, 1, 2].map((v) => TICKS[ch].map((sc, k) => {
    const j = (n) => (((Math.sin((v * 7 + k) * 91.7 + n * 37.3) * 43758.5453) % 1) * 0.03);
    return brushPath(sc.p.map(([u, w], i) => [gb.cx + (u + j(i * 2)) * hw, gb.cy + (w + j(i * 2 + 1)) * hh]), sc.w);
  }));
}

const LINES = ["Vignesh", "Ravichandran"];
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function lineLayout(li) {
  const word = LINES[li], tgt = G3.lines[li];
  const xa = [], xb = []; let a = 0, b = 0;
  [...word].forEach((ch, i) => { xa.push(a); xb.push(b); a += G3.sans[ch].adv - 28; b += tgt[i].adv + 18; });
  const wa = a + 28, wb = b - 18;
  return [...word].map((ch, i) => ({
    ch, outline: tgt[i].outline, seed: li * 10 + i,
    ax: xa[i] - wa / 2, bx: xb[i] - wb / 2,
    morph: makeMorph(G3.sans[ch].r, tgt[i].r),
    ticks: TICKS[tgt[i].ch] && tgt[i].outline ? tickVariants(tgt[i].ch, tgt[i].r) : null,
  }));
}
const NAME = [lineLayout(0), lineLayout(1)];
const NAME_W = 9300; // shared viewBox width so both lines use one scale

function MorphName({ hand, topY, botY, scale, opacity, filter, mask }) {
  const t = useMotionValue(0);
  const els = useRef({});
  const boil = useRef(0);
  const gooTooBig = useRef(false);
  useEffect(() => {
    const m = () => { const s = els.current.goo0?.ownerSVGElement; gooTooBig.current = !!s && s.getBoundingClientRect().width * devicePixelRatio > 2400; };
    m(); addEventListener("resize", m); return () => removeEventListener("resize", m);
  }, []);
  useEffect(() => {
    const ctl = animate(t, hand ? 1 : 0, { duration: hand ? 0.6 : 0.38, ease: "linear" });
    return () => ctl.stop();
  }, [hand]);
  useEffect(() => {
    const draw = (v) => {
      NAME.forEach((line, li) => line.forEach((L, i) => {
        const el = els.current[`${li}-${i}`]; if (!el) return;
        const lt = ease(clamp01(v * (1 + (line.length - 1) * 0.012) - i * 0.012));   // cascade; the last letter still lands at 100%
        const d = L.morph(lt), tr = `translate(${lerp(L.ax, L.bx, lt).toFixed(1)} 0)`;
        el.setAttribute("d", d); el.setAttribute("transform", tr);
        if (L.outline) {
          // outline arrives first, then the white drains to black; a second loose stroke makes it read hand-scribbled
          el.setAttribute("fill-opacity", (1 - clamp01((lt - 0.08) / 0.18)).toFixed(3));   // hollow: letters behind stay visible
          el.setAttribute("stroke-width", (clamp01((lt - 0.04) / 0.3) * 17).toFixed(2));
          const sk = els.current[`k${li}-${i}`];
          if (sk) { sk.setAttribute("d", d); sk.setAttribute("transform", `${tr} translate(14 -10)`); sk.setAttribute("opacity", clamp01((lt - 0.45) / 0.4).toFixed(3)); }
          const g = els.current[`s${li}-${i}`];
          if (g) {
            g.setAttribute("transform", `translate(${L.bx.toFixed(1)} 0)`);
            [...g.children].forEach((p, k) => p.setAttribute("opacity", ease(clamp01((v - 0.6 - k * 0.04) / 0.25)).toFixed(3)));
          }
        }
      }));
      [0, 1].forEach((li) => {
        const g = els.current[`goo${li}`], blur = els.current[`blur${li}`]; if (!g || !blur) return;
        const k = Math.sin(Math.PI * clamp01(v)) ** 1.5;
        // the goo blur is re-rasterised every frame across the whole line: on big / high-density screens that's millions
        // of pixels a frame, so there the morph runs without it (the shapes still flow; the blur is barely visible that large)
        if (k < 0.02 || gooTooBig.current) g.removeAttribute("filter");
        else { g.setAttribute("filter", `url(#goo${li})`); blur.setAttribute("stdDeviation", (k * 10).toFixed(1)); }   // lighter than before: the blur is re-rasterised every frame
      });
    };
    const wobble = () => {
      boil.current = (boil.current + 1) % 3;
      NAME.forEach((line, li) => line.forEach((L, i) => {
        const g = L.ticks && els.current[`s${li}-${i}`];
        if (g) [...g.children].forEach((p, k) => p.setAttribute("d", L.ticks[boil.current][k]));
      }));
    };
    draw(t.get()); wobble();
    const id = setInterval(() => { if (t.get() > 0.55) wobble(); }, 125);
    const un = t.on("change", draw);
    return () => { un(); clearInterval(id); };
  }, []);

  return (
    <motion.div className="name-wrap" style={{ scale, opacity, filter, maskImage: mask, WebkitMaskImage: mask }}>
      <h1 className="name" aria-label={LINES.join(" ")}>
        {NAME.map((line, li) => (
          <motion.span key={li} className="name-line" style={{ y: li ? botY : topY }} aria-hidden="true">
            <svg viewBox={`${-NAME_W / 2} -1050 ${NAME_W} 1400`}>
              <defs>
                <filter id={`goo${li}`} x="-5%" y="-30%" width="110%" height="160%" colorInterpolationFilters="sRGB">
                  <feGaussianBlur ref={(e) => (els.current[`blur${li}`] = e)} in="SourceGraphic" stdDeviation="0" result="b" />
                  <feColorMatrix in="b" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -10" />
                </filter>
              </defs>
              <g ref={(e) => (els.current[`goo${li}`] = e)}>
                {line.map((L, i) => L.outline ? null : <path key={i} ref={(e) => (els.current[`${li}-${i}`] = e)} fill="currentColor" />)}
              </g>
              {line.map((L, i) => L.outline ? (
                <g key={`a${i}`}>
                  <path ref={(e) => (els.current[`${li}-${i}`] = e)} fill="currentColor" stroke="currentColor" strokeWidth="0" strokeLinejoin="round" />
                  <path ref={(e) => (els.current[`k${li}-${i}`] = e)} fill="none" stroke="currentColor" strokeWidth="8" strokeLinejoin="round" opacity="0" />
                </g>
              ) : null)}
              {line.map((L, i) => L.ticks ? (
                <g key={`s${i}`} ref={(e) => (els.current[`s${li}-${i}`] = e)} fill="currentColor">
                  {L.ticks[0].map((d, k) => <path key={k} d={d} opacity="0" />)}
                </g>
              ) : null)}
            </svg>
            {/* no photo texture: the cut-paper letters are clean solid shapes in both modes, like the footer VIGNESH */}
          </motion.span>
        ))}
      </h1>
    </motion.div>
  );
}

/* ---------- work ---------- */
// photography projects use the tile layout; their photos keep their own shapes (placeholders until Sanity is wired in)
const photo = (i) => ({ src: PHOTOS[i], tile: TILES[i], w: SIZES[String(i).padStart(2, "0")][0], h: SIZES[String(i).padStart(2, "0")][1] });
// the Work row, in order; `img` picks the placeholder cover photo (until these come from Sanity)
const PROJECTS = [
  { title: "Photography", slug: "photography", img: 9, layout: "photography", client: "Personal work", meta: "Personal work — Photography",
    headline: "[A line about the work.]", roles: ["Photography"],
    description: "[A few sentences about your photography.]", photos: [9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 10].map(photo) },
  { title: "NYC & Back", slug: "nyc-and-back", img: 5, layout: "photography", client: "Personal work", meta: "Personal work — Photography",
    headline: "[A line about the series.]", roles: ["Photography"],
    description: "[A few sentences about the series: where, when and what you were looking for.]", photos: [5, 6, 0, 1, 2, 3, 4, 7, 8, 9, 10].map(photo) },
  { title: "Tara", slug: "tara", img: 0 },
  { title: "DoubleWoo", slug: "doublewoo", img: 1 },
  { title: "Award School", slug: "award-school", img: 2 },
  { title: "Spotify", slug: "spotify", img: 3 },
  { title: "Gen AI", slug: "gen-ai", img: 4 },
];
// from Sanity: images come from its CDN, sized for each use (full photo / 900px tile); their real sizes come along
// so photo tiles reserve their exact shape before loading
// big photos sized to the screen: a phone shows a cover ~72vw wide, so 1200px is already past retina sharpness; loading
// (and decoding) the 2400px desktop copy there cost ~15MB of memory a photo and made the opening scroll stutter
const BIG_W = typeof innerWidth === "number" ? (innerWidth <= 700 ? 1200 : innerWidth <= 1100 ? 1800 : 2400) : 2400;
const TILE_W = typeof innerWidth === "number" && innerWidth <= 700 ? 600 : 900;   // phones: 600px tiles (the grid is 4 across), still sharp at 3x
const sImg = (m, w) => `${m.asset.url}?w=${w === 2400 ? BIG_W : w}&fit=max&auto=format&q=82`;
// these pages start with their own cover (RV), so the picture tapped in Work is the one that carries on into the page. Their
// Sanity pages don't include it; if it's added there later, it moves to the front instead of showing twice
const COVER_FIRST = new Set(["photography", "project-09", "algorithm-and-blues"]);
const sameImg = (a, b) => a?.asset?.url && a.asset.url === b?.asset?.url;
const fromSanity = (q0) => {
  const q = COVER_FIRST.has(q0.slug) && q0.cover?.asset ? { ...q0,
    photos: q0.photos && [q0.cover, ...q0.photos.filter((m) => !sameImg(m, q0.cover))],
    body: [{ _key: "cover", _type: "imageBlock", size: "full", image: q0.cover }, ...(q0.body || []).filter((b) => !(b && b._type === "imageBlock" && sameImg(b.image, q0.cover)))] } : q0;
  const photo = q.layout === "photography";
  const name = photo ? q.title : q.client || q.title, roles = (q.disciplines || []).filter(Boolean);
  return {
    src: sImg(q.cover, 2400), title: q.title, slug: q.slug, layout: photo ? "photography" : "case",
    client: name, headline: q.headline || "", year: q.year ? String(q.year) : "", roles, services: (q.services || []).filter(Boolean),
    description: q.summary || "",
    meta: photo ? "Personal work — Photography" : [q.client, roles[0]].filter(Boolean).join(" — "),
    ...(photo ? { photos: (q.photos || []).filter((m) => m && m.asset).map((m) => ({ src: sImg(m, 2400), tile: sImg(m, TILE_W), w: m.asset.w, h: m.asset.h })) } : {}),
    // a case study's page shows only what was put in its Page section (the cover is the Work card, not repeated here, except COVER_FIRST)
    body: photo ? [] : (q.body || []).filter(Boolean),
  };
};
// the picture a Work card flies into: the page's first block when that's an image, else the cover hero
const leadOf = (b) => { const m = b && (b._type === "imageBlock" ? b.image : (b._type === "imagePair" || b._type === "imageGrid") && b.images && b.images[0]); return m && m.asset ? sImg(m, 2400) : null; };
const WORK = SANITY.projects ? SANITY.projects.map(fromSanity) : PROJECTS.map(({ img, ...p }) => ({
  src: PHOTOS[img], meta: "[Client — Discipline]",
  // project page (placeholders until these come from Sanity)
  client: p.title, headline: "[A one-line headline for the project.]", year: "2026",
  roles: ["Art direction", "Creative strategy", "Motion"],
  description: "[A short paragraph about the brief, the idea and what was made. Two or three sentences is plenty.]",
  ...p,
}));
// projects that live in the code, not in Sanity: Cursair's page embeds its interactive story (cursair/, copied to
// dist/cursair by build.js). On the public site the phone parts play as demos; on a Mac running PhoneDraw they pair for real.
WORK.push({
  src: cursairCover, title: "Pointer", slug: "cursair", layout: "case", client: "Pointer", heroName: "Pointer", sep: ".",   // heroName: how the title spells it; sep: what joins it to the headline
  headline: "", year: "2026",
  roles: ["Product design", "UI/UX design", "Motion", "Prototyping"], services: ["UI/UX design", "Motion", "Digital experiences"],
  description: "I wanted to play Duck Hunt with my iPhone as the light gun. So I built Pointer, one of my first vibe coding projects. Aim your iPhone at your Mac and the cursor follows. Tap to click. Draw on the big screen. Lay it flat and it’s a trackpad.",
  meta: "Pointer — Product design", body: [], embed: "/cursair/index.html?embed",
});
// Match the Mood: a campaign concept; its page embeds the live prototype (match-the-mood/, copied to dist by build.js)
WORK.unshift({   // first in the row (RV: "don't start with Tara")
  src: moodCover, mobileCardSrc: mood3x4, mobileRatio: "16 / 9", title: "Match the Mood",   // 3:4 portrait poster on mobile Work cards; 16:9 landscape on desktop & project hero
  slug: "match-the-mood", layout: "case", client: "Mood Tea (AWARD School brief)", heroName: "Match the Mood.",
  headline: "", year: "2025",
  roles: ["Creative strategy", "Concept", "UI/UX design", "Prototype"], services: [],
  awards: ["Best in Brief", "Nominated for Nationals"],
  description: "A social-first idea for Mood Tea, now introducing coffee. Mood asks one question on its story, coffee or tea, and DMs back a scroll to match: energizing for coffee, soothing for tea. Every week, a wrap shows the split.",
  meta: "Mood Tea (AWARD School brief) — Campaign", body: [], embed: "/match-the-mood/index.html?embed",
});
// the category line under each name in the Work caption (Work row only), by slug
const CATEGORY = {
  "tara": "Creative Direction", "nyc-and-back": "Shot by Vignesh", "award-school": "Art Direction",
  "algorithm-and-blues": "Visual Exploration", "project-09": "Art Direction", "photography": "Shot by Vignesh",
  "cursair": "Creative Technology", "match-the-mood": "Art Direction / Social Campaign",
};
WORK.forEach((w) => { w.category = CATEGORY[w.slug] || (w.layout === "photography" ? "Shot by Vignesh" : ""); });
const N = WORK.length;
// landing → Work: the first 69% of the scroll opens the photo to full size (207vh, the pace it always had); the rest is
// the side cards sliding out, given its own long stretch so they open at the same gentle pace as the photo did (they
// used to have the last 29vh and shot out). (Superseded: see landP / W_END / SP0 below.)
// phones get shorter stretches between sections (Work's hold and close, About's pull-up), same proportions, so a thumb
// doesn't scroll through screens of near-empty space; read once at load
const PHONE = typeof matchMedia === "function" && matchMedia("(max-width: 700px)").matches;
// phones: Work is the whole screen (each project on its tall cover) and closes into the About portrait
const FULLW = true;   // follows the live width (calcDims), not the width at load: a window narrowed after loading kept the old cards
WORK.forEach((w) => { if (TALL[w.slug]) w.tallSrc = TALL[w.slug]; });
const DESKTOP_ROOMS = true;
const LAND_VH = 100, HOLD_VH = 0, EXIT_VH = LAND_VH, TRACK_VH = 100 + LAND_VH + HOLD_VH + EXIT_VH;   // no dead hold after Work (RV: "freezing frames in and out of Work": 10vh where scrolling moved nothing read as a freeze); Work closes back in before About; the exit gets the same scroll length as the entry so both play at one pace
// the scroll position for a point `vh` along the track, the way the scroll-linked animation counts it (track height
// minus the screen's clientHeight). On iPhone Safari CSS vh is the tall (toolbar-hidden) screen, so the old
// "offsetTop + vh × screen" put Work 60px short of fully open: the snap, the click and arriving back all stopped early.
function trackY(el, vh) { return el.offsetTop + (vh / (TRACK_VH - 100)) * (el.offsetHeight - vpH()); }
// one movement, one pace: landing → Work is a single near-linear curve (a touch of ease at both ends), with every part
// on it overlapping — the window grows while the row already slides out from behind it and the backdrop fades in
const pace = (r) => 0.75 * r + 0.25 * (0.5 - 0.5 * Math.cos(Math.PI * r));   // the one curve both the entry and the exit run on
const landP = (u) => pace(Math.min(1, Math.max(0, u) / LAND_VH));
const W_END_FULL = 0.86;   // phones, full screen: no side cards to slide out after it, so the window uses the time
const fullS = (o) => { const t = clamp01(o); return t * t * (3 - 2 * t); };
const W_END = 0.62, SP0 = 0.15;   // the window is full at 62%; the row starts opening at 15% and lands at 100%
// the exit mirrors the entry on the same curve and length: the row folds in over 0–0.85 while the window, from 0.3,
// closes at the entry's pace, zooming back in and dissolving over the last stretch as About rises. All overlapping.
const X_FOLD = 0.85, X_SHRINK = 0.3, X_FADE = 0.62;
const ABOUT_PULL_VH = 85;   // About is pulled up under the pinned stage so its first line follows ~12vh below the dissolving window
// the scroll point (vh) where the window starts to dissolve: from here the row rides up with the page, so About follows it
// at a steady gap like one section passing on to the next, never sliding under it and never leaving a blank screen
const U_FADE = (() => { let lo = 0, hi = 1; for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (pace(m) < X_FADE) lo = m; else hi = m; } return LAND_VH + HOLD_VH + lo * EXIT_VH; })();
const wrapD = (d) => ((((d + N / 2) % N) + N) % N) - N / 2;              // shortest way round the loop
const mod = (v) => (((Math.round(v)) % N) + N) % N;

const SIDE = 0.58; // side cards' size relative to the centre card
const smooth = (d) => { const t = Math.min(Math.abs(d), 1); return t * t * (3 - 2 * t); };
function offsetFor(d, dims) {
  if (dims.full) return d * dims.cw;   // phones: full-screen pages side by side
  const cs = dims.cw * SIDE, first = dims.cw / 2 + dims.gap + cs / 2, a = Math.abs(d);
  // ease the first step so the card glides out of (and into) the centre
  const o = a <= 1 ? first * (a * 0.4 + smooth(a) * 0.6) : first + (a - 1) * (cs + dims.gap);
  return Math.sign(d) * o;
}
// Blurred backdrops (Work and both footers): each picture arrives ALREADY blurred, and the page only stretches it.
// No CSS filter on these layers: iPhone Safari re-ran a full-screen blur(40–90px) while the page scrolled and froze
// for 1–2s on every section change (measured in iOS Safari: rAF gaps of 1.0–2.0s, gone once the filter was removed).
// Sanity photos: its CDN blurs them (256px, blur 300: only colour fields left, like option A). Same-site photos: a
// 16px copy (saturation baked in) smoothed up to 256px on a canvas, once, in idle time.
const softBg = new Map();   // key → URL, or null when the picture can't be read
function softOf(src, sat = 1.3) {
  const key = src + "|" + sat;
  if (softBg.has(key)) return Promise.resolve(softBg.get(key));
  if (LOCAL_SOFT.has(key)) { const url = LOCAL_SOFT.get(key); return decodeImg(url).then(() => { softBg.set(key, url); return url; }); }
  if (/cdn\.sanity\.io/.test(src)) {
    const url = src.split("?")[0] + "?w=256&blur=300&fm=png";   // PNG: lossless, so no compression blocks when stretched
    return decodeImg(url).then(() => { softBg.set(key, url); return url; }, () => { softBg.set(key, null); return null; });
  }
  return new Promise((done) => {
    const im = new Image(); im.crossOrigin = "anonymous";
    im.onload = () => {
      try {
        const ar = im.naturalHeight / im.naturalWidth;
        let c = document.createElement("canvas"); c.width = 16; c.height = Math.max(1, Math.round(16 * ar));
        let x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(im, 0, 0, c.width, c.height);
        const d = x.getImageData(0, 0, c.width, c.height), px = d.data;
        for (let i = 0; i < px.length; i += 4) {   // CSS saturate(), baked in
          const l = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
          for (let k = 0; k < 3; k++) px[i + k] = Math.max(0, Math.min(255, l + (px[i + k] - l) * sat));
        }
        x.putImageData(d, 0, 0);
        for (let w = 32; w <= 256; w *= 2) {   // doubling steps: repeated smoothing reads as a soft blur, with no creases
          const n = document.createElement("canvas"); n.width = w; n.height = Math.max(1, Math.round(w * ar));
          const nx = n.getContext("2d"); nx.imageSmoothingQuality = "high"; nx.drawImage(c, 0, 0, n.width, n.height); c = n;
        }
        const url = c.toDataURL("image/png");
        softBg.set(key, url); done(url);
      } catch { softBg.set(key, null); done(null); }
    };
    im.onerror = () => { softBg.set(key, null); done(null); };
    im.src = src;
  });
}
function useSoft(src, sat) {
  const key = src + "|" + sat;
  const [u, setU] = useState(() => softBg.get(key));
  useEffect(() => { let live = true; setU(softBg.get(key)); if (!softBg.has(key)) softOf(src, sat).then((v) => live && setU(v)); return () => { live = false; }; }, [key]);
  return u;
}
// background work (preloading photos) waits until the page is still: not within 250ms of a scroll or touch, then in
// the browser's idle time. iPhone Safari has no requestIdleCallback, and the old 300ms-timer stand-in decoded photos
// in the middle of the first scroll — the stutter when starting on a phone
let lastMove = 0;
if (typeof window !== "undefined") ["scroll", "touchmove", "wheel"].forEach((t) => document.addEventListener(t, () => { lastMove = performance.now(); }, { passive: true, capture: true }));
function whenQuiet(f) {
  const ric = window.requestIdleCallback;
  const tryRun = () => { const wait = 250 - (performance.now() - lastMove); if (wait > 0) return setTimeout(tryRun, wait + 30); ric ? ric(f, { timeout: 2000 }) : setTimeout(f, 60); };
  setTimeout(tryRun, 120);
}
// after load, in idle time: each Work cover decoded (so cards don't stall as the row opens) and its backdrop built
// the trail's 900px copies come first: they're needed the moment the cursor moves on the landing
const trailReady = new Set();
if (typeof window !== "undefined") addEventListener("load", () => {
  const idle = whenQuiet;
  let k = 0;
  const step = () => {
    if (k < WORK.length) { const src = WORK[k++].src; Promise.all([softOf(src), decodeImg(src)]).finally(() => idle(step)); }
    else if (k < WORK.length + FOOT_BG.length) { softOf(FOOT_BG[k++ - WORK.length], FOOT_SAT).finally(() => idle(step)); }
  };
  idle(step);
});
function WorkBgImg({ src }) {
  const soft = useSoft(src, 1.3);
  return soft ? <img className="soft" src={soft} alt="" /> : null;   // never the raw photo under a live blur
}
const FOOT_SAT = 1.9;
function FootBgImg({ src, className }) {
  const soft = useSoft(src, FOOT_SAT);
  return soft ? <img src={soft} alt="" className={className} /> : null;
}

// the project name under Work rides the same spring as the photos (pos): each name sits one step to the side per
// project and fades as it moves off, so changing project (arrows, swipe, drag, pips) slides the names across with the
// row instead of a separate quick fade (RV: "the text in work should slide in just like the [photos]"). Loops like the row.
const TITLE_STEP = 90;   // px between neighbouring names
function WorkTitle({ i, title, category, pos }) {
  const x = useTransform(pos, (po) => wrapD(i - po) * TITLE_STEP);
  const opacity = useTransform(pos, (po) => clamp01(1 - Math.abs(wrapD(i - po)) * 1.6));
  const vis = useTransform(opacity, (o) => (o < 0.01 ? "hidden" : "visible"));
  return (
    <motion.span className="title" style={{ x, opacity, visibility: vis }} aria-hidden="true">
      <span className="title-name">{title}</span>
      {category && <span className="title-cat">{category}</span>}
    </motion.span>
  );
}

function WorkCard({ i, w, base, spread, pos, radius, dims, onPick, clipW, clipR, inner, fade, centreOff, fg }) {
  // fan out from behind the centre over the whole stretch the scroll gives it (nearest pair first, the next pairs a
  // beat later, all landing together), so they open at the same unhurried pace as the photo before them
  const fan = (sp, d) => { const o = (Math.min(Math.abs(d), 3) - 1) * 0.1, t = clamp01((sp - o) / (1 - o)); return t; };   // linear: the scroll curve itself carries the ease, so the row moves at the window's pace
  const x = useTransform([pos, spread], ([po, sp]) => { const d = wrapD(i - po); return offsetFor(d, dims) * (dims.full ? 1 : fan(sp, d)); });
  const sc = useTransform([base, pos], ([b, po]) => (dims.full ? b : b * (1 - smooth(wrapD(i - po)) * (1 - SIDE))));   // side tiles are their final size from the start: they slide out from behind the window, never shrink on the way
  // solid cards: further ones stay hidden until they've slid clear; side cards dim with darkness, not transparency
  const op = useTransform([pos, spread, fade, centreOff], ([po, sp, f, co]) => { const d = wrapD(i - po); if (co && Math.abs(d) < 0.5) return 0; if (dims.full) return Math.abs(d) < 0.5 ? f : sp > 0.999 && Math.abs(d) < 1.5 ? 1 : 0; return (Math.abs(d) < 1.5 || fan(sp, d) > 0.85 ? 1 : 0) * f; });   // never translucent while browsing: fully on or fully off (hidden behind its neighbour); fades only on the way out
  // side cards darken with a black veil, not a brightness filter (the same look; a filter made Safari repaint the photo)
  const shade = useTransform(pos, (po) => (dims.full ? 0 : smooth(wrapD(i - po)) * 0.45));
  // the centre card keeps the About portrait drawn (invisible) and ready, or the first trip into About froze while it loaded
  const pv = useTransform([pos, fg.on], ([po, on]) => (on && Math.abs(wrapD(i - po)) < 0.5 ? "visible" : "hidden"));
  const imgScale = useTransform([inner, clipW], ([n, cw]) => n / cw);   // counter-scaled inside the closing window
  const z = useTransform(pos, (po) => 100 - Math.round(Math.abs(wrapD(i - po)) * 10));
  // mark the centre card (no re-render) so only it gets the hover zoom that says "open me"
  const ref = useRef(null);
  useEffect(() => { const set = (po) => { const el = ref.current, c = String(Math.abs(wrapD(i - po)) < 0.5); if (el && el.dataset.centre !== c) el.dataset.centre = c; }; set(pos.get()); return pos.on("change", set); }, [pos]);
  return (
    <motion.button ref={ref} className="card" data-i={i} style={{ x, scale: sc, opacity: op, zIndex: z, borderRadius: radius }}
      onClick={() => onPick(i)} aria-label={`Open ${w.title}`} tabIndex={-1}>
      <motion.span className="card-clip" style={dims.full ? { x: fg.x, y: fg.y, scaleX: fg.sx, scaleY: fg.sy, borderRadius: fg.r } : { scale: clipW, borderRadius: clipR }}>
        <motion.img src={(dims.full && w.tallSrc) || (dims.mobile && w.mobileCardSrc) || w.src} alt="" draggable="false" style={dims.full ? { scaleX: fg.ix, scaleY: fg.iy } : { scale: imgScale }} />
        {dims.full && <motion.img src={portrait} alt="" draggable="false" style={{ inset: "auto", left: "50%", top: "50%", width: dims.pw, height: dims.ph, maxWidth: "none", marginLeft: -dims.pw / 2, marginTop: -dims.ph / 2, scaleX: fg.px, scaleY: fg.py, opacity: fg.po, visibility: pv, willChange: "transform, opacity" }} />}
        <motion.span className="card-shade" style={{ opacity: shade }} />
      </motion.span>
    </motion.button>
  );
}

// over a Work card (mouse only) the cursor becomes a word in RV's cut-paper letters, at the menu's size and with the
// menu's morph: VIEW on the centre card (opens its page), PREV / NEXT on a side card (brings it to the centre).
// It appears by morphing Inter Tight into paper, like a menu item lighting up, and changes word scrap by scrap.
const CC_WORDS = ["VIEW", "NEXT", "PREV"];
function CardCursor() {
  const ref = useRef(null), paths = useRef([]);
  const [mode, setMode] = useState(null);   // null | "VIEW" | "PREV" | "NEXT"
  // Work's empty space: an arrow in the same circle, up in the screen's top half (a click glides back to the landing),
  // down in the bottom half (a click glides on to About)
  const [arrow, setArrow] = useState(null);   // null | "up" | "down"
  const W = useMemo(() => Math.max(...CC_WORDS.map((w) => MENU[w].w)) + INK_PAD_X * 2, []);   // roomy box: the paper letters reach past the word's own width, and a clipped box would crop them
  const morphs = useRef({});
  const shape = (word, i, paper) => { const M = MENU[word], L = M.letters[i];
    return paper ? { key: `${word}${i}p`, r: L.b.r, x: L.x1 - (L.b.adv * M.k) / 2, k: M.k, col: L }
                 : { key: `${word}${i}b`, r: L.g.r, x: L.x0 - L.g.adv / 2, k: 1, col: null }; };
  const from = useRef(null), to = useRef(null), t = useMotionValue(1);
  const lastArrow = useRef(null); lastArrow.current = arrow;
  // the letter morphs are worked out ahead, a few at a time while the page is idle after loading (RV: "the Work cursor
  // lags and jumps when we first load"): each one was computed on the spot the first time it played, and the first
  // sweep over the row stalled the page ~0.4s mid-move, so the cursor froze and then leapt to the pointer
  useEffect(() => {
    if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const jobs = [];
    CC_WORDS.forEach((w) => [0, 1, 2, 3].forEach((i) => {
      jobs.push([shape(w, i, false), shape(w, i, true)]);
      CC_WORDS.forEach((v) => { if (v !== w) jobs.push([shape(v, i, true), shape(w, i, true)]); });
    }));
    const idle = window.requestIdleCallback || ((f) => setTimeout(() => f({ timeRemaining: () => 8 }), 50));
    const cancel = window.cancelIdleCallback || clearTimeout;
    let id = 0, k = 0;
    const work = (dl) => {
      do {
        const [a, b] = jobs[k++], key = a.key + ">" + b.key;
        if (!morphs.current[key]) morphs.current[key] = makeMorph(a.r, b.r);
      } while (k < jobs.length && dl.timeRemaining() > 6);
      if (k < jobs.length) id = idle(work, { timeout: 1500 });
    };
    const start = setTimeout(() => { id = idle(work, { timeout: 1500 }); }, 1200);   // after the intro has played
    return () => { clearTimeout(start); cancel(id); };
  }, []);
  useEffect(() => {
    if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let last = null, lastA = null;
    const setA = (a) => { if (a !== lastA) { lastA = a; setArrow(a); } };
    const set = (m) => { if (m !== last) { last = m; setMode(m); } };
    let px = null, py = 0, raf = 0, lock = null;
    // pressing PREV / NEXT slides the row, so a different card (or empty space, mid-slide) passes under a still pointer;
    // the word stays put until the pointer itself moves away, so it can be pressed again and again
    const LOCK_PX = 10;
    // what's under the pointer decides the icon; checked on every move, and again the moment the page changes beneath a
    // still pointer (Work arriving / leaving, a new centre card), so the icon morphs in step. Only those moments: a check
    // on every scroll frame forced the browser to re-hit-test mid-animation and made scrolling stutter.
    const check = (target, x, y) => {
      if (lock) {
        if (Math.hypot(x - lock.x, y - lock.y) < LOCK_PX) { setA(null); return set(lock.m); }
        lock = null;
      }
      const card = target?.closest?.('.stage[data-home="true"] .card');
      // never over (or within a disc's reach of) the Work caption: the arrow would sit on the project's name
      const cap = document.querySelector(".work-ui .caption"), cr = cap && cap.getBoundingClientRect(), PAD = 44;
      const nearCap = cr && cr.width && x > cr.left - PAD && x < cr.right + PAD && y > cr.top - PAD && y < cr.bottom + PAD && +getComputedStyle(cap.parentElement).opacity > 0.05;
      setA(null);
      if (!card) return set(null);
      if (card.dataset.centre === "true") return set("VIEW");
      const r = card.getBoundingClientRect();
      set(r.left + r.width / 2 < innerWidth / 2 ? "PREV" : "NEXT");
    };
    const move = (e) => {
      px = e.clientX; py = e.clientY;
      const el = ref.current; if (el) el.style.transform = `translate3d(${Math.round(px)}px, ${Math.round(py)}px, 0)`;
      check(e.target, px, py);
    };
    const recheck = () => { if (px == null || raf) return; raf = requestAnimationFrame(() => { raf = 0; check(document.elementFromPoint(px, py), px, py); }); };
    const mo = new MutationObserver(recheck);
    mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-home", "data-centre"] });
    const out = () => { px = null; lock = null; set(null); setA(null); };
    const down = (e) => {
      ref.current?.toggleAttribute("data-press", true);
      if (last === "PREV" || last === "NEXT") lock = { m: last, x: e.clientX, y: e.clientY };
    };
    const up = () => ref.current?.removeAttribute("data-press");
    addEventListener("pointermove", move); addEventListener("pointerdown", down); addEventListener("pointerup", up);
    document.addEventListener("pointerleave", out); addEventListener("blur", out);
    return () => { removeEventListener("pointermove", move); removeEventListener("pointerdown", down); removeEventListener("pointerup", up); document.removeEventListener("pointerleave", out); removeEventListener("blur", out);
      mo.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  useEffect(() => {
    document.documentElement.toggleAttribute("data-arrow-cursor", !!arrow);
    if (arrow) ref.current?.setAttribute("data-arrow", arrow); else ref.current?.removeAttribute("data-arrow");
    ref.current?.toggleAttribute("data-on", !!(mode || arrow));
  }, [arrow]);
  useEffect(() => {
    document.documentElement.toggleAttribute("data-card-cursor", !!mode);
    ref.current?.toggleAttribute("data-on", !!(mode || lastArrow.current));
    if (!mode) return;   // leaving: it just fades; the next word starts from Inter Tight again
    const wasOn = to.current && to.current.word;
    from.current = { word: mode, s: [0, 1, 2, 3].map((i) => wasOn ? shape(to.current.word, i, true) : shape(mode, i, false)) };
    to.current = { word: mode, s: [0, 1, 2, 3].map((i) => shape(mode, i, true)) };
    t.jump(0);
    const c = animate(t, 1, { duration: 0.34, ease: "linear" });
    return () => c.stop();
  }, [mode]);
  useEffect(() => { if (!mode) { const id = setTimeout(() => { to.current = null; }, 220); return () => clearTimeout(id); } }, [mode]);
  useEffect(() => {
    const draw = (v) => {
      if (!to.current) return;
      // the scraps' true colours (the frosted disc behind them gives the contrast); in dark mode every word wears the
      // WORK menu item's four colours, letter for letter, so the cursor matches the lit menu
      const dark = document.documentElement.dataset.theme !== "light";
      const col = (sh, i) => (!sh.col ? "var(--fg)" : dark ? MENU.WORK.letters[i].colour : sh.col.colour);
      to.current.s.forEach((b, i) => {
        const a = from.current.s[i], p = paths.current[i]; if (!p) return;
        const key = a.key + ">" + b.key, m = morphs.current[key] || (morphs.current[key] = makeMorph(a.r, b.r));
        const lt = ease(clamp01(v * 1.09 - i * 0.03));   // the menu's cascade: every letter reaches 100% at the end
        p.setAttribute("d", m(lt));
        p.setAttribute("transform", `translate(${lerp(a.x, b.x, lt).toFixed(1)} 0) scale(${lerp(a.k, b.k, lt).toFixed(4)})`);
        p.style.fill = `color-mix(in srgb, ${col(b, i)} ${(lt * 100).toFixed(1)}%, ${col(a, i)})`;
      });
    };
    draw(t.get()); return t.on("change", draw);
  }, [mode]);
  return (
    <div ref={ref} className="card-cursor" aria-hidden="true">
      <div className="cc-disc" />
      <svg className="cc-arrow" viewBox="0 0 24 24"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" /></svg>
      <svg className="cc-ink" viewBox={`${-W / 2} ${-880 - INK_PAD_Y} ${W} ${1000 + INK_PAD_Y * 2}`}
        ref={(e) => { if (!e || e.dataset.snapped) return; e.dataset.snapped = 1;   // whole-pixel size and offset: a fractional one renders the letters soft
          const em = parseFloat(getComputedStyle(e).fontSize), w = 2 * Math.round((W / 1000) * em / 2), h = 2 * Math.round(((1000 + INK_PAD_Y * 2) / 1000) * em / 2);
          Object.assign(e.style, { width: `${w}px`, height: `${h}px`, marginLeft: `${-w / 2}px`, marginTop: `${-h / 2}px` }); }}>
        {[0, 1, 2, 3].map((i) => <path key={i} ref={(e) => (paths.current[i] = e)} />)}
      </svg>
    </div>
  );
}

/* ---------- menu: Inter Tight → RV's colour cut-paper letters on hover, and while its section is on screen ---------- */
// The nav sits on a difference blend (stays readable over photos), which would invert the paper colours, so the
// morph is drawn on its own layer above it at the link's exact spot; the link's own outline hides while it shows.
// light mode: same hue, darkened until it reads on the #f5f5f7 page (≥ 3:1), so pale scraps (yellow, beige) stay visible
const onLight = (hex) => {
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const bg = lum([245, 245, 247]);
  let c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (let k = 0; k < 40 && (bg + 0.05) / (lum(c) + 0.05) < 3; k++) c = [c[0] * 0.97, c[1] * 0.925, c[2] * 0.93];   // darken and warm a touch: yellow → mustard, not olive
  return "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
};
const MENU = (() => {
  const out = {};
  for (const w of ["WORK", "ABOUT", "CONTACT", "RV", "VIEW", "NEXT", "PREV"]) {
    const A = G3.menu.base[w], B = G3.menu.paper[w];
    const pos = (L) => { let x = 0; const c = L.map((g) => { const v = x + g.adv / 2; x += g.adv; return v; }); return { c: c.map((v) => v - x / 2), w: x }; };
    const pa = pos(A), pb = pos(B), k = Math.min(1, (pa.w * 1.12) / pb.w);   // never much wider than its own slot
    out[w] = { w: pa.w, k, base: A.map((g, i) => `<path d="${g.r.join("")}" transform="translate(${(pa.c[i] - g.adv / 2).toFixed(1)} 0)"/>`).join(""),
      letters: A.map((g, i) => ({ g, b: B[i], x0: pa.c[i], x1: pb.c[i] * k, colour: G3.menu.colours[w][i], light: onLight(G3.menu.colours[w][i]) })) };
  }
  return out;
})();
const MENU_VB = (w) => `${-w / 2} -880 ${w} 1000`;   // 1000 units = 1em, baseline at 0
// the paper letters (plus their cut edge) reach past the word's own box, so the ink layer gets room built in rather
// than relying on overflow: visible, which some browsers drop on a faded / filtered layer and then crop the letters
const INK_PAD_X = 700, INK_PAD_Y = 360;
const INK_VB = (w) => `${-w / 2 - INK_PAD_X} ${-880 - INK_PAD_Y} ${w + INK_PAD_X * 2} ${1000 + INK_PAD_Y * 2}`;
function MenuLink({ word, label, className = "", href, onClick, on, show }) {   // show: hold the hover shape without a pointer
  const M = MENU[word];
  const a = useRef(null), ink = useRef(null), paths = useRef([]);
  const [rect, setRect] = useState(null);
  const [hover, setHover] = useState(false);
  const t = useMotionValue(on ? 1 : 0);   // mounted on its own section (a new page): already lit, no flash from plain text
  const morphs = useMemo(() => M.letters.map((L) => makeMorph(L.g.r, L.b.r)), [word]);
  useLayoutEffect(() => {   // before paint, so a page change's snapshot already has the ink layer
    const m = () => { const r = a.current?.querySelector("svg")?.getBoundingClientRect();
      // a hidden link (phones: the links live in the full-screen menu) measures 0×0, and its ink layer drew the paper
      // letters huge just above the screen, showing under the iPhone status bar: no ink layer until it has a size
      setRect(r && r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null); };
    m(); addEventListener("resize", m); document.fonts?.ready.then(m);
    return () => removeEventListener("resize", m);
  }, []);
  const lit = hover || on || show;
  useEffect(() => { const c = animate(t, lit ? 1 : 0, { duration: lit ? 0.34 : 0.26, ease: "linear" }); return () => c.stop(); }, [lit]);
  useLayoutEffect(() => {
    const draw = (v) => {
      const live = v > 0.001;
      if (a.current) a.current.style.setProperty("--base-op", live ? "0" : "1");
      // at rest the ink layer is a faint solid echo of the letters (var(--nav-echo)) over the inverting nav,
      // which lifts them where the difference blend lands on mid-tones (Work photos) without changing the effect
      if (ink.current) ink.current.style.opacity = live ? "1" : "";
      M.letters.forEach((L, i) => {
        const p = paths.current[i]; if (!p) return;
        const lt = live ? ease(clamp01(v * (1 + (M.letters.length - 1) * 0.03) - i * 0.03)) : 0;   // cascade, and every letter reaches 100% at the end
        p.style.strokeWidth = live ? "" : "0";   // the cut edge belongs to the paper; the resting echo is the plain letter
        p.setAttribute("d", morphs[i](lt));
        p.setAttribute("transform", `translate(${lerp(L.x0 - L.g.adv / 2, L.x1 - (L.b.adv * M.k) / 2, lt).toFixed(1)} 0) scale(${lerp(1, M.k, lt).toFixed(4)})`);
        p.style.fill = `color-mix(in srgb, var(--paper) ${(lt * 100).toFixed(1)}%, var(--fg))`;
      });
    };
    draw(t.get()); return t.on("change", draw);
  }, [morphs, !!rect]);   // redraw once the ink layer exists
  return (
    <>
      <a ref={a} href={href} onClick={onClick} aria-label={label || word} aria-current={on ? "true" : undefined} className={`menu-link ${className}`}
        onPointerEnter={(e) => e.pointerType === "mouse" && setHover(true)} onPointerLeave={() => setHover(false)}
        onFocus={() => setHover(true)} onBlur={() => setHover(false)}>
        <svg viewBox={MENU_VB(M.w)} style={{ width: `${M.w / 1000}em` }} aria-hidden="true" fill="currentColor" dangerouslySetInnerHTML={{ __html: M.base }} />
      </a>
      {rect && createPortal(
        <svg ref={ink} className="menu-ink" viewBox={INK_VB(M.w)} aria-hidden="true"
          style={(() => { const u = rect.height / 1000; return { left: rect.left - INK_PAD_X * u, top: rect.top - INK_PAD_Y * u, width: rect.width + INK_PAD_X * 2 * u, height: rect.height + INK_PAD_Y * 2 * u }; })()}>
          {M.letters.map((L, i) => <path key={i} ref={(e) => (paths.current[i] = e)} style={{ "--paper-dark": L.colour, "--paper-light": L.light }} />)}
        </svg>, document.body)}
    </>
  );
}

/* mobile menu item: the same morph, drawn big and inline (the full-screen menu has no blend to escape) */
function MenuBig({ word, i, href, onClick, on }) {
  const M = MENU[word];
  const base = useRef(null), paths = useRef([]);
  const [press, setPress] = useState(false);
  const t = useMotionValue(0);
  const morphs = useMemo(() => M.letters.map((L) => makeMorph(L.g.r, L.b.r)), [word]);
  const lit = on || press;
  useEffect(() => { const c = animate(t, lit ? 1 : 0, { duration: lit ? 0.34 : 0.26, ease: "linear" }); return () => c.stop(); }, [lit]);
  useEffect(() => {
    const draw = (v) => {
      const live = v > 0.001;
      if (base.current) base.current.style.opacity = live ? "0" : "1";
      M.letters.forEach((L, k) => {
        const p = paths.current[k]; if (!p) return;
        p.style.opacity = live ? "1" : "0"; if (!live) return;
        const lt = ease(clamp01(v * (1 + (M.letters.length - 1) * 0.03) - k * 0.03));   // cascade, every letter reaches 100%
        p.setAttribute("d", morphs[k](lt));
        p.setAttribute("transform", `translate(${lerp(L.x0 - L.g.adv / 2, L.x1 - (L.b.adv * M.k) / 2, lt).toFixed(1)} 0) scale(${lerp(1, M.k, lt).toFixed(4)})`);
        p.style.fill = `color-mix(in srgb, var(--paper) ${(lt * 100).toFixed(1)}%, var(--fg))`;
      });
    };
    draw(t.get()); return t.on("change", draw);
  }, [morphs]);
  return (
    <a href={href} onClick={onClick} className="mmenu-item" style={{ "--i": i }} aria-label={word} aria-current={on ? "true" : undefined}
      onPointerDown={() => setPress(true)} onPointerUp={() => setPress(false)} onPointerLeave={() => setPress(false)} onPointerCancel={() => setPress(false)}>
      <svg viewBox={MENU_VB(M.w)} style={{ width: `${M.w / 1000}em` }} aria-hidden="true">
        <g ref={base} fill="currentColor" dangerouslySetInnerHTML={{ __html: M.base }} />
        {M.letters.map((L, k) => <path key={k} ref={(e) => (paths.current[k] = e)} className="mmenu-paper" style={{ "--paper-dark": L.colour, "--paper-light": L.light, opacity: 0 }} />)}
      </svg>
    </a>
  );
}

/* ---------- site nav (shared by the home page and project pages) ---------- */
// phones, landing: RV turns to cut paper each time the scroll tab's letters become the ball, and back as they land. It
// reads the tab's own animation clock at each change, so the two can't drift; two timers a cycle, nothing per frame
const CUE_ON = 0.44, CUE_OFF = 0.757;   // the ball starts to grow / hits the floor (cue-ball in template.html)
function useCueBeat(active) {
  const [lit, setLit] = useState(false);
  useEffect(() => {
    if (!active) return;
    let id = 0;
    const tick = () => {
      clearTimeout(id);
      const an = document.querySelector(".dr-cue-lift i")?.getAnimations?.()[0], d = an && an.effect.getComputedTiming().duration;
      if (!d || an.currentTime == null) { setLit(false); return; }   // desktop keeps the mouse; reduced motion keeps still
      const t = (an.currentTime % d) / d, on = t >= CUE_ON && t < CUE_OFF;
      setLit(on);
      id = setTimeout(tick, Math.max(16, ((on ? CUE_OFF : t < CUE_ON ? CUE_ON : 1 + CUE_ON) - t) * d + 4));
    };
    tick();
    addEventListener("resize", tick); document.addEventListener("visibilitychange", tick);
    return () => { clearTimeout(id); removeEventListener("resize", tick); document.removeEventListener("visibilitychange", tick); setLit(false); };
  }, [active]);
  return lit;
}
function RvMark({ menuOpen, beat, onClick }) {
  const lit = useCueBeat(beat && !menuOpen);
  return <MenuLink word="RV" label="RV, back to the top" className="mark" href="/" onClick={onClick} on={false} show={menuOpen || lit} />;
}
function SiteNav({ section, onTop, onWork, onAbout, onContact, beat = false }) {
  // phones: full-screen menu, page scroll paused while open; a tap closes it and goes to the section
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  useFocusTrap(menuOpen, menuRef, true);
  useEffect(() => {
    if (!menuOpen) return;
    lenis?.stop(); document.documentElement.classList.add("menu-open");
    const key = (e) => e.key === "Escape" && setMenuOpen(false);
    const wide = () => innerWidth > 700 && setMenuOpen(false);
    addEventListener("keydown", key); addEventListener("resize", wide);
    return () => { lenis?.start(); document.documentElement.classList.remove("menu-open"); removeEventListener("keydown", key); removeEventListener("resize", wide); };
  }, [menuOpen]);
  const go2 = (fn) => (e) => { document.documentElement.classList.remove("menu-open"); lenis?.start(); setMenuOpen(false); fn(e); };
  return (
    <>
      <header className="nav">
        <RvMark menuOpen={menuOpen} beat={beat} onClick={menuOpen ? go2(onTop) : onTop} />
        <nav aria-label="Primary">
          <MenuLink word="WORK" href="/#work" onClick={onWork} on={section === "work"} />
          <MenuLink word="ABOUT" href="/#about" onClick={onAbout} on={section === "about"} />
          <MenuLink word="CONTACT" href="/#contact" onClick={onContact} on={section === "contact"} />
        </nav>
        <div className="nav-end">
          <ThemeToggle />
          <button className="burger" type="button" aria-expanded={menuOpen} aria-controls="mobile-menu" aria-label={menuOpen ? "Close menu" : "Open menu"}
            onClick={() => setMenuOpen((o) => !o)}><span /><span /></button>
        </div>
      </header>
      <div ref={menuRef} id="mobile-menu" className="mmenu" tabIndex={-1} data-open={menuOpen} aria-hidden={!menuOpen} inert={menuOpen ? undefined : ""}>
        <nav aria-label="Menu">
          <MenuBig word="WORK" i={0} href="/#work" onClick={go2(onWork)} on={section === "work"} />
          <MenuBig word="ABOUT" i={1} href="/#about" onClick={go2(onAbout)} on={section === "about"} />
          <MenuBig word="CONTACT" i={2} href="/#contact" onClick={go2(onContact)} on={section === "contact"} />
        </nav>
        <div className="mmenu-foot">
          <CopyEmail />
          <span>Perth, Australia · <PerthTime /></span>
          <SocialIcons className="mmenu-socials" />
        </div>
      </div>
    </>
  );
}

/* ---------- pages: "/" is the home page, "/work/<slug>" a project page (client-side, no reloads) ---------- */
let pendingTarget = null;   // where to land when going back to the home page from a project ("work" | "about" | "contact")
let returnIndex = null;     // which project to centre in the Work row when coming back from its page
let setRoute = () => {};
// Routes are "/" and "/work/<slug>". On the real site they're the address's path. Inside the claude.ai share link the
// site is served from a sub-folder of a frame that reloads the page if the path changes (which dropped people back on
// the landing page), so there the route lives in the address's #: "#work-<slug>", and the path never moves.
const HASH_ROUTES = /claudeusercontent\.com$/.test(location.hostname) || /[?&]hash-routes\b/.test(location.search);   // ?hash-routes tries it locally
const currentRoute = () => {
  if (!HASH_ROUTES) return location.pathname;
  const m = location.hash.match(/^#work-([\w-]+)$/);
  return m ? `/work/${m[1]}` : "/";
};
const routeUrl = (path) => {
  if (!HASH_ROUTES) return path;
  const m = path.match(/^\/work\/([^/]+)/);
  return location.pathname + location.search + (m ? `#work-${m[1]}` : "");
};
// A trackpad keeps sending scroll events for a second or more after the fingers lift (momentum). Clicking "All work"
// right after swiping up to reach it used to land in Work and then let that leftover momentum scroll the new page
// back up to the landing on its own. So after every page change the wheel is ignored until the stream pauses
// (a 220ms gap means the fingers are off and any new swipe is a real one), for at most 2s.
// The first 0.7s is ignored outright: the page change itself can stall a frame long enough to look like a pause.
let inertiaUntil = 0, inertiaLast = 0, inertiaHard = 0;
const swallowInertia = () => { const t = performance.now(); inertiaUntil = t + 2000; inertiaHard = t + 700; inertiaLast = t; };
if (typeof window !== "undefined") addEventListener("wheel", (e) => {
  const now = performance.now();
  if (now > inertiaUntil) return;
  if (now > inertiaHard && now - inertiaLast > 220) { inertiaUntil = 0; return; }   // a pause: this is a fresh gesture, let it through
  inertiaLast = now; e.preventDefault(); e.stopImmediatePropagation();
}, { capture: true, passive: false });
function navigate(path, target = null, index = null, push = true) {
  pendingTarget = target; returnIndex = index; swallowInertia();
  if (push) history.pushState(null, "", routeUrl(path));
  setRoute(path);
}
// Page changes and the photo lightbox use the site's own "glide" (not the browser's View Transitions, which flashed a
// bare frame in Safari before starting): the old view is frozen as a copy laid over the new one and fades away, while
// the clicked photo flies from where it was to where it lands (Work card ⇄ the project's first image, the pager's
// preview → the next project, a photo tile ⇄ the lightbox). Same timing and easing as before, the same in every browser.
// the photo the new page lands on, decoded before the swap: otherwise the flying photo lands on an empty tile, which
// then pops in (the blink when going Next / Previous)
const decodeImg = (src) => { const im = new Image(); im.src = src; return im.decode().catch(() => {}); };
if (typeof window !== "undefined" && !TOUCH) TRAIL_IMAGES.forEach((src) => decodeImg(src).then(() => trailReady.add(src)));   // the trail is mouse-only: phones never download these   // decodeImg never rejects
function landingPhoto(path, index) {
  const m = path.match(/^\/work\/([^/]+)\/?$/), q = m && WORK.find((w) => w.slug === m[1]);
  if (q) return q.layout === "photography" ? q.photos[0].tile : (q.body && q.body.length && leadOf(q.body[0])) || q.src;
  return index != null && WORK[index] ? WORK[index].src : null;
}
// phones: a Work card shows the tall cover, its project page the original. When a photo flies between those two, this finds
// where the original sits inside the tall one, so both are drawn lined up and it reads as one picture, never two
const baseOf = (u) => new URL(u, location.href).href.split("?")[0];
function tallPair(a, b) {
  const w = WORK.find((x) => x.tallSrc && TALL_MAP[x.slug] && [a, b].some((u) => baseOf(u) === baseOf(x.tallSrc)));
  if (!w || ![a, b].some((u) => baseOf(u) === baseOf(w.src))) return null;
  return { tallFirst: baseOf(a) === baseOf(w.tallSrc), r: TALL_MAP[w.slug].r };
}
const coverFit = (bw, bh, w, h) => { const s = Math.max(bw / w, bh / h); return { x: (bw - w * s) / 2, y: (bh - h * s) / 2, s }; };
const BLANK_GIF = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
const GLIDE_EASE = "cubic-bezier(.65, 0, .35, 1)";
let glideDone = null;   // finishes a glide that's still running when another one starts
function glide({ from = null, to = null, update, photoMs = 650, pageMs = 450, cls = "glide-page" }) {
  glideDone?.();
  const root = document.documentElement;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { root.classList.add(cls); flushSync(update); root.classList.remove(cls); return; }
  const imgOf = (el) => el && (el.tagName === "IMG" ? el : el.querySelector("img"));
  const box = (el, r, radius) => Object.assign(el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: radius });
  // 1. the old view, frozen: a copy of the page (and an open lightbox) over everything, on the page's own background
  const fromImg = imgOf(from), fromRect = fromImg && from.getBoundingClientRect(), fromRadius = from ? getComputedStyle(from).borderRadius : "0px";
  from?.setAttribute("data-glide-from", "");
  const veil = document.createElement("div");
  veil.className = "glide-veil"; veil.setAttribute("aria-hidden", "true"); veil.inert = true;
  const bodyBg = getComputedStyle(document.body).backgroundColor;
  veil.style.background = bodyBg && bodyBg !== "rgba(0, 0, 0, 0)" ? bodyBg : getComputedStyle(root).backgroundColor;
  [document.getElementById("root"), document.querySelector("body > .lightbox")].forEach((el) => {
    if (!el) return;
    // only what's on screen is worth copying: photos far off screen (a long project page, the footer's backdrops) are
    // left out of the copy, so Safari doesn't decode dozens of them at once to paint a frame nobody sees
    const offscreen = [...el.querySelectorAll("img")].map((im) => { const r = im.getBoundingClientRect(); return r.width < 1 || r.bottom < -40 || r.top > innerHeight + 40 || r.right < -40 || r.left > innerWidth + 40 ? [im.offsetWidth, im.offsetHeight] : null; });
    const c = el.cloneNode(true);
    // each keeps its exact box (so nothing in the copy shifts), just without a picture to load
    c.querySelectorAll("img").forEach((im, i) => { const sz = offscreen[i]; if (!sz) return; im.removeAttribute("srcset"); im.src = BLANK_GIF; Object.assign(im.style, { width: `${sz[0]}px`, height: `${sz[1]}px`, visibility: "hidden" }); });
    c.removeAttribute("id"); c.querySelectorAll("[id]").forEach((e) => e.removeAttribute("id"));
    c.querySelectorAll(".card-cursor").forEach((e) => e.remove());
    c.querySelectorAll("[data-glide-from]").forEach((e) => { e.style.visibility = "hidden"; });   // the photo itself is flying
    // Safari paints a copied lazy / async image blank for a frame (the blink going Next / Previous, which copies a long
    // project page full of lazy images): the copies load eagerly and decode in step with the paint
    c.querySelectorAll("img").forEach((e) => { e.loading = "eager"; e.decoding = "sync"; });
    // a copied video or embed starts empty: a video keeps its current frame as a picture, an embed becomes blank space
    const vids = el.querySelectorAll("video");
    c.querySelectorAll("video").forEach((v, i) => {
      const src = vids[i], cv = document.createElement("canvas");
      cv.className = v.className; cv.style.cssText = v.style.cssText; cv.style.width = "100%"; cv.style.height = "100%"; cv.style.display = "block"; if (src) cv.style.objectFit = getComputedStyle(src).objectFit;
      cv.width = src?.videoWidth || 1; cv.height = src?.videoHeight || 1;
      try { src && cv.getContext("2d").drawImage(src, 0, 0); } catch {}
      v.replaceWith(cv);
    });
    c.querySelectorAll("iframe").forEach((f) => { const d = document.createElement("div"); d.className = f.className; d.style.cssText = "width:100%;height:100%"; f.replaceWith(d); });
    if (el.id === "root") Object.assign(c.style, { position: "absolute", left: "0", top: `${-getY()}px`, width: `${root.clientWidth}px`, height: "auto", overflow: "visible" });
    veil.appendChild(c);
  });
  from?.removeAttribute("data-glide-from");
  document.body.appendChild(veil);
  // 2. the photo, lifted off at the exact spot it was
  let ghost = null;
  if (fromRect && fromRect.width > 1) {
    ghost = document.createElement("div"); ghost.className = "glide-photo"; ghost.setAttribute("aria-hidden", "true");
    box(ghost, fromRect, fromRadius);
    const a = document.createElement("img"); a.src = fromImg.currentSrc || fromImg.src; a.alt = ""; ghost.appendChild(a);
    document.body.appendChild(ghost);
  }
  // 3. swap to the new view underneath (it reads `cls` while mounting: a project page reached this way skips its own reveal)
  root.classList.add(cls);
  flushSync(update);
  let finished = false, toEl = null; const anims = [];
  const finish = () => {
    if (finished) return; finished = true;
    if (glideDone === finish) glideDone = null;
    // hand over: show the real photo first and take the flying copy away two frames later. Removing it in the same
    // frame let Safari paint the large photo (lightbox, next page) blank for a frame while it decoded: a flicker.
    if (toEl) toEl.style.visibility = "";
    veil.remove(); root.classList.remove(cls);
    const g = ghost, a = anims.slice();
    if (!g) { a.forEach((x) => x.cancel()); return; }
    const done = () => { g.remove(); a.forEach((x) => x.cancel()); };
    const ti = imgOf(toEl);
    const ready = ti ? ti.decode().catch(() => {}) : Promise.resolve();
    Promise.race([ready, new Promise((r) => setTimeout(r, 400))]).then(() => requestAnimationFrame(() => requestAnimationFrame(done)));
  };
  glideDone = finish;
  // 4. once the new view has settled (the home page jumps to Work and lays its row out in the next frames), fly
  requestAnimationFrame(() => requestAnimationFrame(async () => {
    if (finished) return;
    toEl = ghost && to ? to() : null;
    // a landing photo with no size yet (still loading, and nothing sets its box): wait for it, briefly, while the frozen
    // old view still covers everything. Photos that know their shape (the lightbox) fly at once and sharpen on arrival.
    const ti = imgOf(toEl), r0 = toEl && toEl.getBoundingClientRect();
    if (ti && r0 && r0.width < 2 && !(ti.complete && ti.naturalWidth)) {
      await Promise.race([new Promise((ok) => { ti.addEventListener("load", ok, { once: true }); ti.addEventListener("error", ok, { once: true }); }), new Promise((ok) => setTimeout(ok, 900))]);
      await new Promise((ok) => requestAnimationFrame(ok));
      if (finished) return;
    }
    anims.push(veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: pageMs, easing: GLIDE_EASE, fill: "forwards" }));
    const r = toEl && toEl.getBoundingClientRect();
    if (!ghost || !r || r.width < 2 || r.bottom < 0 || r.top > innerHeight) {   // nowhere on screen to land: the photo just fades with the page
      toEl = null;
      if (ghost) anims.push(ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: pageMs, easing: GLIDE_EASE, fill: "forwards" }));
      setTimeout(finish, pageMs + 30); return;
    }
    toEl.style.visibility = "hidden";
    const toImg = imgOf(toEl), toSrc = toImg && (toImg.currentSrc || toImg.src);
    if (toSrc && toSrc !== ghost.firstChild.src) {   // a different picture lands (the cover → the page's first image): they blend on the way
      const a = ghost.firstChild, b = document.createElement("img"); b.src = toSrc; b.alt = "";
      const pair = tallPair(a.src, toSrc);
      if (!pair) {
        ghost.appendChild(b);
        anims.push(b.animate([{ opacity: 0 }, { opacity: 1 }], { duration: photoMs, easing: GLIDE_EASE, fill: "forwards" }));
      } else {
        // the same artwork: the original's place, seen from the tall end and from the page end; both pictures ride one path
        // between the two. The tall one stays underneath, the original comes in (or goes) while they match exactly
        const [rx, ry, rw, rh] = pair.r, tallImg = pair.tallFirst ? a : b, orig = pair.tallFirst ? b : a;
        const seen = (box, tall) => {
          const f = tall ? coverFit(box.width, box.height, 1080, 2340) : coverFit(box.width, box.height, rw, rh);
          return tall ? { x: f.x + rx * f.s, y: f.y + ry * f.s, s: f.s } : f;
        };
        const at = [seen(fromRect, pair.tallFirst), seen(r, !pair.tallFirst)];
        const px = (x, y, w, h) => ({ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
        const back = tallImg.cloneNode(); ghost.replaceChildren(back, tallImg, orig);   // back: fills the corners neither reaches on the way
        const ride = { duration: photoMs, easing: GLIDE_EASE, fill: "both" };
        anims.push(tallImg.animate(at.map((p) => px(p.x - rx * p.s, p.y - ry * p.s, 1080 * p.s, 2340 * p.s)), ride));
        anims.push(orig.animate(at.map((p) => px(p.x, p.y, rw * p.s, rh * p.s)), ride));
        anims.push(orig.animate(pair.tallFirst ? [{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 1, offset: 0.65 }, { opacity: 0 }], { duration: photoMs, easing: "linear", fill: "both" }));
      }
    }
    const k = (rr, rad) => ({ left: `${rr.left}px`, top: `${rr.top}px`, width: `${rr.width}px`, height: `${rr.height}px`, borderRadius: rad });
    anims.push(ghost.animate([k(fromRect, fromRadius), k(r, getComputedStyle(toEl).borderRadius)], { duration: photoMs, easing: GLIDE_EASE, fill: "forwards" }));
    setTimeout(finish, Math.max(photoMs, pageMs) + 30);
  }));
}
async function transitionTo(path, { from = null, target = null, index = null, push = true } = {}) {
  // back to Work: brief pre-decode (80ms cap so clicks never stall; glide() holds the ghost until the landing image decodes)
  const srcs = path === "/" && index != null ? [-1, 0, 1].map((d) => WORK[(index + d + WORK.length) % WORK.length].src) : [landingPhoto(path, index)].filter(Boolean);
  if (srcs.length) await Promise.race([Promise.all(srcs.map(decodeImg)), new Promise((r) => setTimeout(r, 80))]);
  const to = () => (path === "/" ? index != null && document.querySelector(`.card[data-i="${index}"]`) : document.querySelector(".pb img.is-hero, .proj-hero, .photo-tile.is-hero"));
  glide({ from, to, update: () => navigate(path, target, index, push), cls: "vt-page" });
}
// the photo lightbox: a tile flies into the large photo and back, the rest crossfades
function viewMorph(name, from, update, to) {
  glide({ from, to, update, cls: "vt-lb" });   // the same timing and curve as going into and out of a project
}
const openProject = (p, from) => transitionTo(`/work/${p.slug}`, { from });
const backToWork = (p, push = true) => transitionTo("/", { from: document.querySelector(".proj-hero, .pb img.is-hero, .photo-tile.is-hero"), target: "work", index: WORK.indexOf(p), push });
const embedFullCtl = { close: null, ignorePop: false };
function Root() {
  const [path, setPath] = useState(currentRoute);
  setRoute = setPath;
  useEffect(() => {
    const pop = () => {
      if (embedFullCtl.ignorePop) { embedFullCtl.ignorePop = false; return; }
      if (embedFullCtl.close) { embedFullCtl.close(true); return; }
      const cur = document.querySelector(".proj")?.dataset.slug, from = cur && WORK.find((w) => w.slug === cur);
      const to = currentRoute();
      if (from && to === "/") backToWork(from, false);   // browser back from a project: fold the page back into its card
      else transitionTo(to, { push: false });
    };
    addEventListener("popstate", pop); return () => removeEventListener("popstate", pop);
  }, []);
  const arriving = pendingTarget;   // read during render: the home page clears it in its own (earlier-running) effect
  useLayoutEffect(() => { if (!arriving) { stopTouchAnim(); setY(0); lenis?.scrollTo(0, { immediate: true, force: true }); } }, [path]);
  const m = path.match(/^\/work\/([^/]+)\/?$/);
  const project = m && WORK.find((w) => w.slug === m[1]);
  return project ? <ProjectPage key={project.slug} p={project} /> : <App />;
}

// the project description as written in Sanity, set neatly: blank lines make paragraphs, a single return stays a line
// break, doubled spaces collapse, and a pasted link becomes a short "View …" link on its own line instead of a raw URL
const URL_RE = /https?:\/\/[^\s]+/g;
const linkLabel = (u) => (/gallery/i.test(u) ? "View the gallery" : /behance|dribbble|instagram|vimeo|youtube|youtu\.be/i.test(u) ? `View on ${new URL(u).hostname.replace(/^www\./, "").split(".")[0].replace(/^./, (c) => c.toUpperCase()).replace("Youtu", "YouTube").replace("Youtube", "YouTube")}` : "Visit the site");
function Description({ text }) {
  const links = [];
  const paras = text.replace(/\r/g, "").split(/\n\s*\n/).map((para) => para.replace(URL_RE, (u) => { links.push(u.replace(/[).,]+$/, "")); return ""; })
    .split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean)).filter((ls) => ls.length);
  return <>
    {paras.map((ls, i) => <p key={i}>{ls.map((l, j) => <React.Fragment key={j}>{j > 0 && <br />}{l}</React.Fragment>)}</p>)}
    {links.length > 0 && <p className="proj-links">{links.map((u) => <a key={u} href={u} target="_blank" rel="noopener noreferrer" title={u}>{linkLabel(u)}<span aria-hidden="true"> ↗</span></a>)}</p>}
  </>;
}

/* ---------- project page: big "Client, headline." title with the description under it, a rule with Client / Year / Role, then the hero ---------- */
function ProjectPage({ p }) {
  const i = WORK.indexOf(p), next = WORK[(i + 1) % WORK.length], prev = WORK[(i - 1 + WORK.length) % WORK.length];
  const reduce = useReducedMotion();
  const home = (target) => (e) => { e.preventDefault(); transitionTo("/", { target }); };
  const back = (e) => { e?.preventDefault(); backToWork(p); };
  // arriving from a Work card: the photo flies into place, so skip the hero's own reveal and let the text follow it
  const [viaCard] = useState(() => document.documentElement.classList.contains("vt-page"));
  useEffect(() => { document.title = `${p.layout === "photography" ? p.title : p.client} — Vignesh Ravichandran`; return () => { document.title = "Vignesh Ravichandran — Multidisciplinary Creative"; }; }, [p]);
  useEffect(() => { const k = (e) => { if (e.key === "Escape" && !document.documentElement.classList.contains("lb-open")) back(); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [p]);
  const photoPage = p.layout === "photography";
  const [lightbox, setLightbox] = useState(-1);
  // every picture on the page, in order: a photography page's photos, a case study's image blocks, or the cover standing in
  const hero = useRef(null);
  const shots = useMemo(() => (photoPage ? p.photos : p.body && p.body.length ? shotsOf(p.body) : null), [p]);
  const shotList = shots || (hero.current ? [hero.current] : []);
  const shotEl = (i) => document.querySelector(`.proj [data-shot="${i}"]`);
  const [still, setStill] = useState(false);   // while the viewer is open, pictures scrolled in underneath skip their reveal
  const openPhoto = (i, el) => {
    if (!shots) { const im = el.querySelector("img"); hero.current = { src: p.src, tile: p.src, w: im.naturalWidth || 16, h: im.naturalHeight || 9 }; }
    const ph = shots ? shots[i] : hero.current;
    lbLoad(ph.src);
    setStill(true);
    viewMorph("lb-photo", el, () => setLightbox(i), () => document.querySelector(".lightbox .lb-cur"));
  };
  // the page shows faintly behind the viewer: when the picture on screen sits off the page's visible part, the page glides to
  // it, so closing always flies back into its own place
  const under = useRef(null);
  const bringUnder = (i, now = false) => {
    under.current?.stop(); under.current = null;
    const el = shotEl(i), b = el && el.getBoundingClientRect(); if (!b) return;
    if (b.top >= 90 && b.bottom <= innerHeight - 40) return;
    const y0 = getY(), y1 = Math.max(0, Math.min(maxScrollY(), y0 + b.top - Math.max(90, (innerHeight - b.height) / 2)));
    if (now || reduce) setY(y1); else under.current = animate(y0, y1, { duration: 0.7, ease: EASE_IO, onUpdate: setY });
  };
  const closePhoto = (i) => {
    // any catching up left to do happens under the frozen copy of the old view, never as a visible jump
    viewMorph("lb-photo", document.querySelector(".lightbox .lb-cur"), () => { setLightbox(-1); bringUnder(i, true); }, () => shotEl(i));
    setTimeout(() => setStill(false), 900);
  };
  // arriving by a page transition the text starts rising at once, while the old page is still fading out
  const lag = viaCard ? 0.04 : 0.1;
  const rise = (n) => reduce
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.3, ease: EASE_OUT } }
    : { initial: { opacity: 0, y: viaCard ? 14 : 24 }, animate: { opacity: 1, y: 0 }, transition: { duration: viaCard ? 0.55 : 0.75, delay: lag + n * 0.05, ease: EASE_OUT } };
  return (
    <main className="page proj" data-slug={p.slug}>
      <div className="proj-shade" aria-hidden="true" />
      <SiteNav section="work" onTop={home(null)} onWork={back} onAbout={home("about")} onContact={(e) => { e.preventDefault(); smoothTo(maxScrollY()); }} />
      <header className="proj-head">
        <motion.a className="proj-back" href="/#work" onClick={back} {...rise(0)}><span aria-hidden="true">←</span> All work</motion.a>
        <motion.h1 className="proj-title" {...rise(1)}>{photoPage ? p.title : p.heroName || p.client}{p.headline ? <>{p.sep ?? ","}<br />{p.headline}</> : null}</motion.h1>
        {p.description && <motion.div className="proj-desc" {...rise(2)}><Description text={p.description} /></motion.div>}
        {p.awards?.length > 0 && <motion.ul className="proj-awards" aria-label="Recognition" {...rise(2.5)}>{p.awards.map((a) => (
          <li key={a}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="6" /><path d="M8.5 13.9 7 22l5-3 5 3-1.5-8.1" /></svg>{a}</li>))}</motion.ul>}
        {p.services?.length > 0 && <motion.ul className="proj-services" aria-label="Services" {...rise(2.5)}>{p.services.map((x) => <li key={x}>{x}</li>)}</motion.ul>}
      </header>
      <motion.dl className="proj-meta" {...rise(3)}>
        <div><dt>{photoPage ? "Series" : "Client"}</dt><dd>{photoPage ? p.title : p.client}</dd></div>
        {p.year && <div><dt>Year</dt><dd>{p.year}</dd></div>}
        {p.roles.length > 0 && <div><dt>Role</dt><dd><ul>{p.roles.map((r) => <li key={r}>{r}</li>)}</ul></dd></div>}
      </motion.dl>
      {photoPage ? (
        <PhotoGrid photos={p.photos} viaCard={viaCard} onOpen={openPhoto} still={still} />
      ) : (
        p.body && p.body.length > 0 ? <ProjectBody blocks={p.body} viaCard={viaCard} onOpen={openPhoto} still={still} /> : <>
          {/* no Page blocks yet: the cover stands in. The hero: either the Work card that flew here, or (direct visit) the site's mask reveal — window grows to full, photo 115% → 100% */}
          <motion.figure className={`proj-hero${p.mobileRatio ? " has-mobile" : ""}`} style={p.mobileRatio ? { "--m-ratio": p.mobileRatio } : undefined} initial={viaCard || reduce ? false : { clipPath: "inset(14% 18% 14% 18% round 10px)" }} animate={{ clipPath: "inset(0% 0% 0% 0% round 10px)" }}
            transition={{ duration: 1.3, delay: 0.35, ease: EASE_IO }}>
            <button type="button" className="pb-zoom" data-shot={0} aria-label="View image full screen" onClick={(e) => openPhoto(0, e.currentTarget)}>
              <motion.img src={p.src} alt="" initial={viaCard || reduce ? false : { scale: HERO_ZOOM }} animate={{ scale: 1 }} transition={{ duration: 1.6, delay: 0.35, ease: EASE_OUT }} />
            </button>
          </motion.figure>
        </>
      )}
      {p.embed && <EmbedStory src={p.embed} title={`${p.client}, the interactive story`} />}
      {lightbox >= 0 && <Lightbox photos={shotList} start={lightbox} onClose={closePhoto} onRest={bringUnder} />}
      {/* previous / next: the chosen photo flies up into that project's hero, so people can browse without going back */}
      <nav className="proj-pager" aria-label="More projects">
        {[[prev, "proj-prev", <><span aria-hidden="true">←</span> Previous</>], [next, "proj-fwd", <>Next <span aria-hidden="true">→</span></>]].map(([q, cls, label]) => (
          <a key={cls} className={`proj-next ${cls}`} href={`/work/${q.slug}`} onClick={(e) => { e.preventDefault(); openProject(q, e.currentTarget.querySelector(".proj-next-media")); }}>
            <span className="proj-next-label">{label}</span>
            <span className="proj-next-title">{q.layout === "photography" ? q.title : q.heroName ? q.heroName.replace(/\.$/, "") : q.client}{q.headline ? <>,<br />{q.headline}</> : null}</span>
            <span className="proj-next-media"><img src={q.src} alt="" loading="lazy" /></span>
          </a>
        ))}
      </nav>
      <MiniFooter />
    </main>
  );
}

// the footers' blurred backdrop: the 900px copies (under a 70px blur they look the same as the full photos, at a fifth
// of the memory), and only three on the page at once — showing (on), the one under it, and the next, ready so its fade
// starts cleanly. All ten full-size photos as blurred GPU layers came to ~250MB on a phone: the lag everywhere.
const FOOT_BG = TILES.slice(0, 10);
const footCls = (i, n, prev) => (i === n ? "on" : i === prev ? "under" : i === (n + 1) % 10 ? "next" : "off");
/* ---------- minimal footer for every page except home (home keeps the big falling-VIGNESH footer): services + contact ---------- */
const SERVICES = ["Art direction", "Creative strategy", "UI/UX design", "Motion", "Digital experiences"];
function MiniFooter() {
  const reduce = useReducedMotion();
  const show = reduce
    ? { initial: { opacity: 0 }, whileInView: { opacity: 1 }, viewport: { once: true }, transition: { duration: 0.3, ease: EASE_OUT } }
    : { initial: { opacity: 0, y: 16 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: "0px 0px -10% 0px" }, transition: { duration: 0.8, ease: EASE_OUT } };
  // same backdrop as the big footer: the photos, heavily blurred, crossfading every 2.6s (pauses when tab is hidden)
  const [n, setN] = useState(0);
  useVisibleInterval(() => setN((v) => (v + 1) % 10), 2600);
  const prev = (n + 9) % 10;
  const bgRef = useRef(null);
  useEffect(() => {   // decode the photos in idle time so the crossfades never stall
    const idle = whenQuiet;
    let k = 0, stop = false;
    const step = () => { const imgs = bgRef.current?.querySelectorAll("img"); if (stop || !imgs || k >= imgs.length) return; imgs[k++].decode().catch(() => {}).finally(() => idle(step)); };
    idle(step); return () => { stop = true; };
  }, []);
  return (
    <footer id="contact" className="mini-foot">
      <div className="foot-bg" aria-hidden="true" ref={bgRef}>
        {FOOT_BG.map((src, i) => <FootBgImg key={i} src={src} className={footCls(i, n, prev)} />)}
      </div>
      <div className="mini-wash" aria-hidden="true" />
      <motion.div className="mini-body" {...show}>
        <div>
          <h2>Services</h2>
          <ul>{SERVICES.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
        <div>
          <h2>Contact</h2>
          <CopyEmail className="mini-mail" />
          <p>Perth, Australia · <PerthTime /></p>
          <SocialIcons className="mini-socials" />
        </div>
      </motion.div>
    </footer>
  );
}

/* ---------- photography: tiles in an even grid, each photo its own shape, centred in its row; tap to view large ---------- */
/* ---------- a case study's page, stacked from its Sanity "Page" blocks in the editor's order ---------- */
const bImg = (m) => (m && m.asset ? { src: sImg(m, 2400), w: m.asset.w, h: m.asset.h, alt: m.alt || "" } : null);
// a case study's pictures in page order, for the full-screen viewer (blocks draw them in this same order)
const blockImgs = (b) => (b._type === "imageBlock" ? [b.image] : b._type === "imagePair" || b._type === "imageGrid" ? b.images || [] : []).filter((m) => m && m.asset);
const shotsOf = (blocks) => blocks.flatMap(blockImgs).map((m) => { const im = bImg(m); return { src: im.src, tile: im.src, w: im.w, h: im.h, alt: im.alt }; });
function BodyImg({ m, hero, n, onOpen }) {
  const im = bImg(m);
  return im ? <button type="button" className="pb-zoom" data-shot={n} aria-label={im.alt ? `View full screen: ${im.alt}` : `View image ${n + 1} full screen`} onClick={(e) => onOpen(n, e.currentTarget)}><img className={hero ? "is-hero" : undefined} src={im.src} alt={im.alt} width={im.w} height={im.h} loading={hero ? "eager" : "lazy"} decoding="async" style={{ aspectRatio: `${im.w} / ${im.h}` }} /></button> : null;
}
const embedUrl = (u) => {
  const yt = u.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{6,})/), vm = u.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  return yt ? `https://www.youtube-nocookie.com/embed/${yt[1]}` : vm ? `https://player.vimeo.com/video/${vm[1]}` : null;
};
function ProjectBody({ blocks, viaCard, onOpen, still }) {
  const reduce = useReducedMotion();
  const firstOf = blocks.map((_, i) => blocks.slice(0, i).reduce((n, b) => n + blockImgs(b).length, 0));   // each block's first picture number
  // each block eases up as it scrolls in, once; the sizes match the studio's Full bleed / Wide / Inset choice.
  // The first block's picture is where a Work card lands, so arriving from a card it's simply there.
  const showAll = reduce
    ? { initial: { opacity: 0 }, whileInView: { opacity: 1 }, viewport: { once: true }, transition: { duration: 0.3, ease: EASE_OUT } }
    : { initial: { opacity: 0, y: 28 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: "0px 0px -8% 0px" }, transition: { duration: still ? 0 : 0.9, ease: EASE_OUT } };
  const cap = (b) => (b.caption ? <figcaption>{b.caption}</figcaption> : null);
  const one = (b, first, n) => {
    const show = first && viaCard ? {} : showAll;
    const size = `pb-${b.size || "full"}`;
    switch (b._type) {
      case "imageBlock": return b.image && b.image.asset ? <motion.figure className={`pb pb-media ${size}`} {...show}><BodyImg m={b.image} hero={first} n={n} onOpen={onOpen} />{cap(b)}</motion.figure> : null;
      case "imagePair": case "imageGrid": {
        const ims = (b.images || []).filter((m) => m && m.asset);
        if (!ims.length) return null;
        const cols = b._type === "imagePair" ? 2 : b.columns || 3;
        return <motion.figure className="pb pb-grid" style={{ "--cols": cols }} {...show}><div>{ims.map((m, i) => <BodyImg key={i} m={m} hero={first && i === 0} n={n + i} onOpen={onOpen} />)}</div>{cap(b)}</motion.figure>;
      }
      case "videoBlock": {
        const poster = bImg(b.poster), emb = b.url && embedUrl(b.url), loop = b.loop !== false;
        if (b.fileUrl) return <motion.figure className={`pb pb-media ${size}`} {...show}><video src={b.fileUrl} poster={poster?.src} playsInline {...(loop ? { autoPlay: true, muted: true, loop: true } : { controls: true, preload: "metadata" })} />{cap(b)}</motion.figure>;
        if (emb) return <motion.figure className={`pb pb-media pb-embed ${size}`} {...show}><iframe src={emb} title={b.caption || "Video"} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen loading="lazy" />{cap(b)}</motion.figure>;
        return b.url ? <motion.p className="pb pb-text" {...show}><a href={b.url} target="_blank" rel="noreferrer">Watch the film →</a></motion.p> : null;
      }
      case "audioBlock": return b.fileUrl ? <motion.figure className="pb pb-audio" {...show}>{b.title && <figcaption>{b.title}</figcaption>}<audio src={b.fileUrl} controls preload="none" /></motion.figure> : null;
      case "textBlock": {
        const items = (b.text || []).filter((t) => t && t.t);
        const out = []; items.forEach((t, i) => {
          if (t.listItem) { const last = out[out.length - 1]; if (last && last.list) last.list.push(t.t); else out.push({ list: [t.t], k: i }); }
          else out.push({ p: t.t, k: i });
        });
        return <motion.div className="pb pb-text" {...show}>{b.heading && <h2>{b.heading}</h2>}{out.map((o) => (o.list ? <ul key={o.k}>{o.list.map((li, j) => <li key={j}>{li}</li>)}</ul> : <p key={o.k}>{o.p}</p>))}</motion.div>;
      }
      case "quoteBlock": return b.quote ? <motion.blockquote className="pb pb-quote" {...show}><p>{b.quote}</p>{b.by && <cite>{b.by}</cite>}</motion.blockquote> : null;
      case "creditsBlock": {
        const cr = (b.credits || []).filter((c) => c && (c.role || c.name));
        return cr.length ? <motion.dl className="pb pb-credits" {...show}>{cr.map((c, i) => <div key={i}><dt>{c.role}</dt><dd>{c.name}</dd></div>)}</motion.dl> : null;
      }
      case "fileBlock": return b.fileUrl ? <motion.p className="pb pb-text" {...show}><a className="pb-file" href={b.fileUrl} target="_blank" rel="noreferrer">{b.label || "Download case study"} <span aria-hidden="true">↓</span></a></motion.p> : null;
      default: return null;   // Lottie isn't drawn yet
    }
  };
  return <section className="proj-body">{blocks.map((b, i) => <React.Fragment key={b._key || i}>{one(b, i === 0, firstOf[i])}</React.Fragment>)}</section>;
}

// a project's own interactive page (same origin), as tall as its content so the site's scroll carries straight through it
function EmbedStory({ src, title }) {
  const reduce = useReducedMotion();
  const [h, setH] = useState(480);
  const [loaded, setLoaded] = useState(false);
  const [phase, setPhase] = useState("idle");   // "idle" | "open" | "closing"
  const ref = useRef(null);
  const closeTimer = useRef(0);
  const pushedHist = useRef(false);
  useEffect(() => () => {
    clearTimeout(closeTimer.current);
    if (embedFullCtl.close) embedFullCtl.close = null;
  }, []);
  useEffect(() => {
    const f = ref.current; let ro = null;
    const hook = () => {
      const b = f && f.contentDocument && f.contentDocument.body; if (!b) return;
      const measure = () => {
        if (f.contentDocument?.documentElement.classList.contains("embed-full")) return;
        const nh = Math.ceil(b.getBoundingClientRect().height);
        if (nh > 40) { setH(nh); setLoaded(true); }
      };
      measure(); ro?.disconnect(); ro = new ResizeObserver(measure); ro.observe(b);
    };
    f.addEventListener("load", hook); hook();
    return () => { f.removeEventListener("load", hook); ro?.disconnect(); };
  }, []);
  const requestClose = (fromPop = false) => {
    setPhase((cur) => {
      if (cur !== "open") return cur;
      if (fromPop) {
        pushedHist.current = false;
      } else if (pushedHist.current) {
        pushedHist.current = false;
        embedFullCtl.ignorePop = true;
        history.back();
      }
      ref.current?.contentWindow?.postMessage({ type: "embed-full", phase: "close" }, "*");
      clearTimeout(closeTimer.current);
      // safety fallback if child never replies
      closeTimer.current = setTimeout(() => setPhase("idle"), 720);
      return "closing";
    });
  };
  useEffect(() => {
    const onMsg = (e) => {
      if (e.source !== ref.current?.contentWindow || !e.data || e.data.type !== "embed-full") return;
      if (e.data.phase === "open") {
        clearTimeout(closeTimer.current);
        if (!pushedHist.current) { history.pushState({ embedFull: true }, "", location.href); pushedHist.current = true; }
        flushSync(() => setPhase("open"));
      }
      else if (e.data.phase === "request-close") { requestClose(false); }
      else if (e.data.phase === "closed") { clearTimeout(closeTimer.current); flushSync(() => setPhase("idle")); }
    };
    addEventListener("message", onMsg);
    return () => removeEventListener("message", onMsg);
  }, []);
  const active = phase !== "idle";
  useEffect(() => {
    if (!active) return;
    embedFullCtl.close = (fromPop) => requestClose(fromPop);
    lenis?.stop(); document.documentElement.classList.add("embed-open");
    const onKey = (e) => { if (e.key === "Escape") requestClose(false); };
    addEventListener("keydown", onKey);
    return () => {
      embedFullCtl.close = null;
      lenis?.start(); document.documentElement.classList.remove("embed-open"); removeEventListener("keydown", onKey);
    };
  }, [active]);
  return (
    <motion.section className="proj-embed" data-loaded={loaded} style={{ height: h }}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 28 }} whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "0px 0px -8% 0px" }} transition={{ duration: reduce ? 0.3 : 0.9, ease: EASE_OUT }}>
      {/* outer section keeps its in-flow height so scroll never shifts while the inner frame glides fullscreen */}
      <div className="proj-embed-frame" data-phase={phase}>
        <div className="proj-embed-bg" onClick={() => requestClose(false)} aria-hidden="true" />
        <iframe ref={ref} src={src} aria-label={title} />
        {active && (
          <button className="embed-close" type="button" onClick={() => requestClose(false)} aria-label="Close live preview">
            <span /><span />
          </button>
        )}
      </div>
    </motion.section>
  );
}

function PhotoGrid({ photos, viaCard, onOpen, still }) {
  const reduce = useReducedMotion();
  const cols = () => (innerWidth <= 700 ? 4 : innerWidth <= 1100 ? 3 : 5);
  const [n, setN] = useState(cols);
  useEffect(() => { const r = () => setN(cols()); addEventListener("resize", r); return () => removeEventListener("resize", r); }, []);
  return (
    <section className="photo-grid" aria-label="Photographs">
      {photos.map((ph, i) => (
        <motion.button key={i} type="button" className={`photo-tile${i === 0 ? " is-hero" : ""}`} data-shot={i} onPointerDown={() => lbLoad(ph.src)} onClick={(e) => onOpen(i, e.currentTarget)} aria-label={`View photo ${i + 1} of ${photos.length}`}
          style={{ aspectRatio: `${ph.w} / ${ph.h}` }}
          initial={i === 0 && viaCard ? false : reduce ? { opacity: 0 } : { opacity: 0, y: 28 }} whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "0px 0px -8% 0px" }} transition={{ duration: still ? 0 : reduce ? 0.3 : 0.9, delay: reduce || still ? 0 : (i % n) * 0.06, ease: EASE_OUT }}>
          <img src={ph.tile} alt="" loading={i < n ? "eager" : "lazy"} decoding="async" width={ph.w} height={ph.h} />
        </motion.button>
      ))}
    </section>
  );
}
// each photo's box in WHOLE pixels, centred: on a fraction, the flying copy and the landed photo rounded differently and the
// photo jolted 1–2px at touchdown. Phones: the full width; larger screens keep room for the arrows
const lbBox = (ph) => {
  const W = innerWidth, H = innerHeight, k = ph.w / ph.h, w0 = Math.min(W <= 700 ? W : Math.min(W * 0.88, 1600), H * 0.84 * k);
  const even = (v, full) => full - 2 * Math.round((full - v) / 2);   // same parity as the screen, so the margins are whole too
  const width = even(w0, W), height = even(w0 / k, H);
  return { width, height, left: (W - width) / 2, top: (H - height) / 2 };
};
// full-size photos already decoded (shared by every viewer): those show at once, the rest start as their tile
const lbReady = new Set();
const lbLoad = (src) => (lbReady.has(src) ? Promise.resolve() : decodeImg(src).then(() => { lbReady.add(src); }));
const LB_GAP = 28;   // px between two photos while swiping
// resolves once no photo is flying: the sharp copy then eases in on the landed photo, instead of popping in at touchdown
const glideLanded = () => new Promise((ok) => { const t = () => (document.querySelector(".glide-photo") ? setTimeout(t, 40) : ok()); t(); });
function LbSlide({ ph, k, cur, pos, y, scale }) {
  const x = useTransform(pos, (v) => (k - v) * (innerWidth + LB_GAP));   // a slide is the screen plus the gap
  const [ready, setReady] = useState(() => ph.src === ph.tile || lbReady.has(ph.src));
  const [had] = useState(ready);
  useEffect(() => { let live = true; if (!ready) lbLoad(ph.src).then(glideLanded).then(() => live && setReady(true)); return () => { live = false; }; }, []);
  return (
    <motion.div className="lb-slide" style={{ x }} aria-hidden={!cur}>
      <motion.div className={`lb-photo${cur ? " lb-cur" : ""}`} style={{ ...lbBox(ph), y: cur ? y : 0, scale: cur ? scale : 1 }}>
        {/* the sharp photo fades in over its tile, which stays: swapping one picture's file blinked in Safari */}
        {ready && ph.src !== ph.tile && <motion.img className="lb-full" src={ph.src} alt={ph.alt || ""} draggable="false" initial={had ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25, ease: "linear" }} />}
        <img src={ph.tile} alt={ph.src === ph.tile ? ph.alt || "" : ""} draggable="false" />
      </motion.div>
    </motion.div>
  );
}
function Lightbox({ photos, start, onClose, onRest }) {
  const n = photos.length, at = (k) => ((k % n) + n) % n;
  const reduce = useReducedMotion();
  const lbRef = useRef(null);
  useFocusTrap(true, lbRef);
  // one number moves everything: which photo is in the middle, with fractions while swiping. It runs past the ends, so the
  // last photo carries on into the first
  const pos = useMotionValue(start), to = useRef(start), run = useRef(null);
  const [mid, setMid] = useState(start);
  useMotionValueEvent(pos, "change", (v) => setMid(Math.round(v)));
  const settle = (k, velocity) => {
    to.current = k; run.current?.stop();
    const done = () => { onRest(at(k)); };
    if (reduce) { pos.jump(k); done(); return; }
    // leaves at the finger's speed and eases onto the photo without swinging past it
    run.current = animate(pos, k, { type: "spring", stiffness: 210, damping: 30, velocity: velocity ?? pos.getVelocity(), restDelta: 0.0005, restSpeed: 0.005, onComplete: done });
  };
  const go = (d) => { if (n > 1) settle(to.current + d); };
  useEffect(() => { if (n > 1) [1, -1, 2].forEach((d) => lbLoad(photos[at(mid + d)].src)); }, [mid]);
  const close = () => { if (closing.current) return; closing.current = true; run.current?.stop(); pos.jump(Math.round(pos.get())); onClose(at(Math.round(pos.get()))); };   // flies back into the picture currently shown
  const closing = useRef(false);
  // drag down to put it back: the photo stays solid and follows the finger, only what's around it clears
  const dragY = useMotionValue(0);
  const scale = useTransform(dragY, [0, 260], [1, 0.88]);
  const around = useTransform(dragY, [0, 260], [1, 0.35]);
  const ptr = useRef(null), swiped = useRef(false);
  const onDown = (e) => {
    if (ptr.current || closing.current || e.target.closest("button")) return;
    run.current?.stop();   // catches a photo that's still moving
    ptr.current = { id: e.pointerId, x: e.clientX, y: e.clientY, p0: pos.get(), moving: Math.abs(pos.get() - to.current) > 0.01, axis: null, trail: [] };
  };
  const onMove = (e) => {
    const p = ptr.current; if (!p || e.pointerId !== p.id) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.axis && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
      p.axis = p.moving || Math.abs(dx) >= Math.abs(dy) ? "x" : "y"; p.x0 = e.clientX; p.y0 = e.clientY;   // from here on, so it doesn't hop by the first few pixels
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    if (!p.axis) return;
    const now = performance.now(); p.trail.push([now, e.clientX, e.clientY]); while (p.trail.length > 2 && now - p.trail[0][0] > 90) p.trail.shift();
    if (p.axis === "x") pos.set(p.p0 - ((e.clientX - p.x0) * (n > 1 ? 1 : 0.2)) / (innerWidth + LB_GAP));
    else { const d = e.clientY - p.y0; dragY.set(d > 0 ? d : d * 0.25); }   // upward drag gets soft friction
  };
  const onUp = (e) => {
    const p = ptr.current; if (!p || e.pointerId !== p.id) return;
    ptr.current = null;
    if (!p.axis) { if (p.moving) { swiped.current = true; setTimeout(() => { swiped.current = false; }, 60); settle(to.current, 0); } return; }
    swiped.current = true; setTimeout(() => { swiped.current = false; }, 60);
    const a = p.trail[0], b = p.trail[p.trail.length - 1], dt = b && a ? b[0] - a[0] : 0, idle = b ? performance.now() - b[0] > 80 : true;
    const vel = (k) => (dt > 0 && !idle ? (b[k] - a[k]) / dt : 0);   // px per ms over the last moments, not the whole drag
    if (p.axis === "x") {
      const W = innerWidth + LB_GAP, vx = e.type === "pointercancel" ? 0 : vel(1), home = to.current, d = pos.get() - home;   // counted from where it was heading, so quick swipes in a row each count
      let k = home;
      if (n > 1) { if (Math.abs(vx) > 0.25) k = home - Math.sign(vx); else if (Math.abs(d) > 0.3) k = home + Math.sign(d); }
      settle(k, (-vx * 1000) / W);
    } else {
      const dy = dragY.get(), vy = vel(2);
      if (e.type !== "pointercancel" && (dy > 90 || (dy > 24 && vy > 0.3))) { close(); return; }
      animate(dragY, 0, { type: "spring", stiffness: 380, damping: 36 });
    }
  };
  useEffect(() => {
    lenis?.stop(); document.documentElement.classList.add("lb-open");
    const k = (e) => { if (e.key === "Escape") close(); if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); };
    addEventListener("keydown", k);
    return () => { run.current?.stop(); lenis?.start(); document.documentElement.classList.remove("lb-open"); removeEventListener("keydown", k); };
  }, []);
  const [, fit] = useState(0);
  useEffect(() => { const r = () => fit((v) => v + 1); addEventListener("resize", r); return () => removeEventListener("resize", r); }, []);   // turning the phone re-fits the photos
  const ks = n > 1 ? [mid - 1, mid, mid + 1] : [mid];
  return createPortal(
    <div ref={lbRef} className="lightbox" role="dialog" aria-modal="true" aria-label={`Image ${at(mid) + 1} of ${n}`} tabIndex={-1}
      onClick={(e) => { if (!swiped.current && !e.target.closest("button")) close(); }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <motion.div className="lb-back" style={{ opacity: around }} aria-hidden="true" />
      {ks.map((k) => <LbSlide key={k} k={k} cur={k === mid} ph={photos[at(k)]} pos={pos} y={dragY} scale={scale} />)}
      <motion.div className="lb-ui" style={{ opacity: around }}>
        <button className="lb-close" type="button" onClick={close} aria-label="Close"><span /><span /></button>
        {n > 1 && <>
          <button className="lb-arrow lb-prev" type="button" onClick={() => go(-1)} aria-label="Previous image">←</button>
          <button className="lb-arrow lb-next" type="button" onClick={() => go(1)} aria-label="Next image">→</button>
          <span className="lb-count">{String(at(mid) + 1).padStart(2, "0")} / {String(n).padStart(2, "0")}</span>
        </>}
      </motion.div>
    </div>, document.body);
}

/* ---------- light / dark ---------- */
// switching themes: just flip the attribute; the theme colours animate themselves (CSS @property transitions)
function applyTheme(next) {
  document.documentElement.dataset.theme = next;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = next === "light" ? "#f5f5f7" : "#0b0b0b";
}

// one icon that morphs: the sun's core swells into a disc, a shadow slides across it to leave a crescent, the rays draw in
const TTIcon = React.forwardRef(({ moon, id }, ref) => (
  <svg ref={ref} className="tt-icon" data-moon={moon} viewBox="0 0 24 24" aria-hidden="true">
    <mask id={id}><rect width="24" height="24" fill="#fff" /><circle className="tt-bite" cx="18.5" cy="5.5" r="7" fill="#000" /></mask>
    <g mask={`url(#${id})`}><circle className="tt-core" cx="12" cy="12" r="8" /></g>
    <path className="tt-rays" d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
));

function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || "dark");
  const other = theme === "dark" ? "light" : "dark";
  const toLight = theme === "dark";
  // hovering the button previews the other mode on the whole page (after a beat, so just passing over doesn't flash);
  // leaving goes back, clicking keeps it. The icon morphs along with it.
  const [tease, setTease] = useState(false);
  const wait = useRef(0);
  // a faint solid echo of the icon above the inverting nav (like the menu letters), placed over the real one
  const icon = useRef(null);
  const [rect, setRect] = useState(null);
  useEffect(() => { const m = () => { const r = icon.current?.getBoundingClientRect(); if (r) setRect({ left: r.left, top: r.top, width: r.width, height: r.height }); }; m(); addEventListener("resize", m); return () => removeEventListener("resize", m); }, []);
  useEffect(() => { applyTheme(tease ? other : theme); }, [tease, theme]);
  const flip = () => { clearTimeout(wait.current); wait.current = 0; setTease(false); setTheme(other); try { localStorage.setItem("rv-theme", other); } catch {} };
  return (
    <button className="theme-toggle" onClick={flip}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") { clearTimeout(wait.current); wait.current = setTimeout(() => setTease(true), 120); } }}
      onPointerLeave={() => { clearTimeout(wait.current); wait.current = 0; setTease(false); }} aria-label={`Switch to ${toLight ? "light" : "dark"} mode`}>
      <TTIcon ref={icon} moon={(tease ? other : theme) === "dark"} id="tt-bite" />
      {rect && createPortal(<span className="tt-echo" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} aria-hidden="true"><TTIcon moon={(tease ? other : theme) === "dark"} id="tt-bite-echo" /></span>, document.body)}
    </button>
  );
}

/* ---------- footer: VIGNESH falls in letter by letter and lands as one word, cut through a dark wash onto the blurred photo rotation ---------- */
// the footer is its own full screen; the letters drop by themselves when it shows (time-based, not scroll-linked)
// when each letter starts falling (share of the footer progress, scattered order) and the swing it falls from
const FOOT_WORD = [
  { ch: "V", d: 0.0, r: -34 },
  { ch: "I", d: 0.09, r: 28 },
  { ch: "G", d: 0.03, r: -22 },
  { ch: "N", d: 0.13, r: 40 },
  { ch: "E", d: 0.06, r: -30 },
  { ch: "S", d: 0.16, r: 24 },
  { ch: "H", d: 0.1, r: -38 },
];
const FOOT_FALL = 0.42;     // share of footer progress each letter spends falling; the last one lands at ~0.58
const FOOT_SQUASH = 0.08;   // a soft plastic settle as it arrives, easing straight to rest (no bounce)
const FOOT_SETTLED = 0.16 + FOOT_FALL + FOOT_SQUASH;   // everything (letters + text) is at rest from here
// the site's rhythm (RV: "don't forget about rhythm across the site"): every section arrives in ~1.5s, so the word's
// fall and lift take ~1.1s of visible motion (FOOT_SETTLED × FOOT_RUN), and going up the page follows once the letters
// are half up on a 1.1s glide: ~1.6s in all, like every other trip. (It was 2.2s per run + a 1.8s glide: ~2.5s.)
// the page's way back up runs at the same even pace as the way down (a scroll that eases out): mostly steady, softened
// at both ends. The S alone peaked at nearly twice the downward speed (RV: "going up is not the same speed").
const footBackEase = openEaseFrom(1.5);   // the same shape as a scroll coming in: sets off at scrolling speed, holds it, eases out (RV: "footer going back needs to be the same as the entry")
const FOOT_RUN = 1.6, FOOT_BACK_S = 1.5;   // going up mirrors coming down in time: down = page 1.5s, letters land ~0.25s after it; up = letters lead by ~0.25s, page 1.5s
const easeOut = (t) => 1 - Math.pow(1 - t, 4);   // decelerates into place and stops exactly there: no overshoot
const segF = (v, a, b) => clamp01((v - a) / (b - a));
// the word, laid out from the baked Libre Baskerville outlines (its hover state) (units: 1000 = font size): each letter's centre and the width
const FG = G3.foot;
const FOOT_LAY = (() => {
  const T = -20;   // -0.02em tracking
  let x = 0;
  const cx = FOOT_WORD.map((l) => { const a = FG.base[l.ch].adv; const c = x + a / 2; x += a + T; return c; });
  const wa = x - T;
  return { cx: cx.map((c) => (c - wa / 2) / 1000), width: wa / 1000, wa };
})();
// morph between Libre Baskerville (t=0, hover) and the cut-paper letters (t=1, rest; shape only, so the wash passes through). Built lazily, once.
let footMorphCache = null;
function footMorphs() {
  if (footMorphCache) return footMorphCache;
  const tgt = FG.paper;
  let x = 0;
  const bc = tgt.map((g) => { const c = x + g.adv / 2; x += g.adv + 12; return c; });
  const wb = x - 12, kB = Math.min(1, (FOOT_LAY.wa * 1.04) / wb);   // keep the morphed word about as wide as the original
  return (footMorphCache = tgt.map((g, i) => {
    const s0 = FG.base[FOOT_WORD[i].ch];
    const dx = (bc[i] - wb / 2) * kB - FOOT_LAY.cx[i] * 1000;   // where this letter's centre moves to, relative to where it sits now
    return { morph: makeMorph(s0.r, g.r), a0: s0.adv, a1: g.adv, dx, k: kB };
  }));
}
// each letter is an outline in a 1.2em × 1.4em box (baseline 1.1em down), moved as its own GPU layer
const LBOX = { w: 1.2, h: 1.4, bl: 1.1 };
function FallLetter({ l, i, f, x, base, fs, vh, m, reduce }) {
  const el = useRef(null), path = useRef(null);
  const leg = useRef({ up: false, t0: 0, e0: 0, e: 0 });
  // scroll-linked fall: drops from above the frame, swinging in and settling upright in its place in the word
  useEffect(() => {
    const blPx = LBOX.bl * fs, mid = fs * 0.36, half = (LBOX.w * fs) / 2;
    const g = leg.current;
    const set = () => {
      const v = f.get();
      if (reduce) {
        if (el.current) {
          el.current.setAttribute("transform", `translate(${x.toFixed(2)} ${base.toFixed(2)}) translate(${-half} ${-blPx})`);
          el.current.setAttribute("opacity", clamp01(v / FOOT_SETTLED).toFixed(3));
        }
        return;
      }
      const t = segF(v, l.d, l.d + FOOT_FALL);
      // the same speed both ways (RV: "the footer words are not going back up at the same speed they dropped"): falling,
      // a letter arrives fast and eases into its spot; lifting, it leaves its spot just as fast and eases out of view.
      // (Playing the fall backwards made it crawl off its spot while the page was already pulling it down.) Each leg
      // starts from wherever the letter is, so turning round mid-way never jumps.
      const up = footerCtl.up;
      if (up !== g.up) { g.up = up; g.t0 = t; g.e0 = g.e; }
      let e;
      if (!up) e = g.t0 >= 1 ? 1 : g.e0 + (1 - g.e0) * easeOut(clamp01((t - g.t0) / (1 - g.t0)));
      else e = g.t0 <= 0 ? 0 : g.e0 * (1 - easeOut(clamp01(1 - t / g.t0)));
      g.e = e;
      let y = lerp(-fs * 0.3 - vh * 0.1, base, e);
      if (base - y < 0.5) y = base;
      const r = up || g.e0 > 0 ? lerp(l.r, 0, e) : lerp(l.r, 0, easeOut(clamp01(t / 0.85)));   // upright as it lands
      // plastic: a gentle squeeze that builds over the last stretch of the fall and releases after
      const p = segF(v, l.d + FOOT_FALL * 0.8, l.d + FOOT_FALL + FOOT_SQUASH);
      const k = !up && p > 0 && p < 1 ? Math.pow(Math.sin(Math.PI * p), 2) : 0;   // the squeeze is the landing only
      // the same placement the old span had (its box's top-left at the origin, turning about (half, baseline)),
      // written as an SVG transform: the letter is now a hole in the wash's mask (see Footer)
      let tf = `translate(${x.toFixed(2)} ${y.toFixed(2)})`;
      if (Math.abs(r) > 0.02) tf += ` translate(0 ${-mid}) rotate(${r.toFixed(3)}) translate(0 ${mid})`;
      if (k > 0.002) tf += ` scale(${(1 + 0.045 * k).toFixed(4)} ${(1 - 0.07 * k).toFixed(4)})`;
      tf += ` translate(${-half} ${-blPx})`;
      if (el.current) { el.current.removeAttribute("opacity"); el.current.setAttribute("transform", tf); }
    };
    set();
    return f.on("change", set);
  }, [f, x, base, fs, vh, reduce]);
  // hover / press morph: the outline flows into its cut-paper shape and slides to its new spot in the word
  useEffect(() => {
    const M = footMorphs()[i];
    const draw = (v) => {
      const lt = ease(clamp01(v * 1.12 - i * 0.02));
      const sc = lerp(1, M.k, lt);
      path.current?.setAttribute("d", M.morph(lt));
      path.current?.setAttribute("transform", `translate(${lerp(-M.a0 / 2, M.dx - (M.a1 * M.k) / 2, lt).toFixed(1)} 0) scale(${sc.toFixed(4)})`);
    };
    draw(m.get());
    return m.on("change", draw);
  }, [m]);
  return (
    <g ref={el}>
      <g transform={`scale(${fs / 1000}) translate(${LBOX.w * 500} ${LBOX.bl * 1000})`}>
        <path ref={path} fill="#000" />
      </g>
    </g>
  );
}
function Footer({ toTop, roomActive }) {
  const ref = useRef(null);
  const reduce = useReducedMotion();
  // The drop plays at the site's pace (~1.1s of visible fall, FOOT_RUN), never scrubbed by the scroll: tied to the
  // glide it fell in ~0.25s during the rush, mostly below the fold. It starts once the word's resting place is on
  // screen, so the whole fall is seen; scrolling back up lifts the letters out the way they came (1.1s), starting at
  // once. Reversals mid-way continue from where the word is.
  const f = useMotionValue(0);
  const wordAt = useRef(0.6);   // share of the footer that must be in view before the word's spot shows (set below)
  useEffect(() => {
    if (roomActive == null) return;
    footerCtl.up = !roomActive;
    if (!roomActive && f.get() > FOOT_SETTLED) f.set(FOOT_SETTLED);
    const target = roomActive ? 1 : 0;
    const d = Math.abs(target - f.get()) * FOOT_RUN;
    const run = d > 0.01 ? animate(f, target, { duration: d, ease: "linear" }) : (f.set(target), null);
    return () => run?.stop();
  }, [roomActive, f]);
  useEffect(() => {
    if (roomActive != null) return;
    const el = ref.current; if (!el) return;
    const host = scrollHost();
    let run = null, to = 0, lastY = getY(), dir = 1, raf = 0;
    const go = (target, full) => {
      if (to === target) return;
      to = target; run?.stop(); footerCtl.up = target === 0;
      if (target === 0 && f.get() > FOOT_SETTLED) f.set(FOOT_SETTLED);   // past this everything is at rest: skip the dead stretch
      const d = Math.abs(target - f.get()) * full;
      run = d > 0.01 ? animate(f, target, { duration: d, ease: "linear" }) : (f.set(target), null);
    };
    const tick = () => {
      raf = 0;
      const y = getY(), dy = y - lastY; lastY = y;
      if (Math.abs(dy) >= 2) dir = Math.sign(dy);   // ignore 1px sub-pixel jitter so VIGNESH never flickers/jumps mid-drop
      const ratio = (vpH() - el.getBoundingClientRect().top) / el.offsetHeight;
      if (ratio < 0.3 || (dir < 0 && ratio < 0.92)) go(0, FOOT_RUN);
      else if (dir > 0 && ratio >= wordAt.current) go(1, FOOT_RUN);
    };
    // going up: the letters rise at the same pace they fell, and the page waits until they're half up
    footerCtl.lift = () => { const v = Math.min(f.get(), FOOT_SETTLED); dir = -1; go(0, FOOT_RUN); return 0; };   // no wait: the page sets off with the letters, at the same speed and for the same time as it came in (RV: "just mirror the way it came in")
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(tick); };
    host.addEventListener("scroll", onScroll, { passive: true }); addEventListener("resize", onScroll); tick();
    return () => { footerCtl.lift = null; host.removeEventListener("scroll", onScroll); removeEventListener("resize", onScroll); cancelAnimationFrame(raf); run?.stop(); };
  }, [f]);
  const [vp, setVp] = useState(() => ({ w: innerWidth, h: vpH() }));
  useEffect(() => { const r = () => setVp({ w: innerWidth, h: vpH() }); addEventListener("resize", r); return () => removeEventListener("resize", r); }, []);
  const lay = FOOT_LAY;
  const fs = Math.min((Math.min(vp.w, MAX_W) * (vp.w < 700 ? 0.88 : 0.76)) / lay.width, vp.h * 0.5);   // word spans ~76% of the content width (88% on phones)
  const left = (vp.w - lay.width * fs) / 2, mid = vp.w / 2;
  // its own full screen: the words sit where they always have and move with the page (no drift)
  // phones (RV: "the footer section height is too long… just reduce it slightly", "it should be alone, no About
  // should be seen"): 48px shorter than the screen, which only uncovers About's own empty bottom padding (56px), never
  // its text. Desktop and tablets keep the full screen.
  const footH = PHONE && roomActive == null ? Math.round(vpH() - 48) : null;
  const sh = footH || vp.h;   // the footer's own height
  const linksRef = useRef(null), [linksH, setLinksH] = useState(120);
  useLayoutEffect(() => { const el = linksRef.current; if (!el) return; const ro = new ResizeObserver(() => setLinksH(el.offsetHeight)); ro.observe(el); return () => ro.disconnect(); }, []);
  const base = PHONE ? (sh + (footH ? 48 : 0)) / 2 - (footH ? 48 : 24) - (fs * 0.72 + sh * 0.05 + linksH) / 2 + fs * 0.72 : sh * 0.48 + fs * 0.36;
  const wordW = lay.width * fs, capTop = base - fs * 0.72;
  const tagTop = Math.max(sh * 0.12, capTop - sh * 0.12);
  const linksTop = base + sh * 0.05;
  wordAt.current = Math.min(0.95, (base + fs * 0.1) / sh);   // the word's baseline is on screen
  // backdrop: the landing rotation, heavily blurred (pauses when tab is hidden)
  const [n, setN] = useState(0);
  useVisibleInterval(() => setN((v) => (v + 1) % 10), 2600);
  const prev = (n + 9) % 10;
  // the text arrives with the word: it comes into focus as the letters land and settles on the same beat
  const reveal = (from, blur) => {
    const op = useTransform(f, [from, FOOT_SETTLED], [0, 1]);
    const y = 0;   // no drift: the text fades and focuses in place, moving only with the page
    const filter = "none";   // no animated blur anywhere (Safari redraws it every frame: the freezes); the fade alone
    return { opacity: op, y, filter };
  };
  const tagIn = reveal(0.04, true), linksIn = reveal(0.3), bottomIn = reveal(0.4);   // the line leads, so the footer never arrives blank

  // the word drops in and rests as the cut-paper letters (no morphing while it falls); once it has landed,
  // hover (mouse) or press-and-hold (touch) morphs it into Libre Baskerville, release morphs it back to paper
  const morph = useMotionValue(1);
  const [hot, setHot] = useState(false);
  const [kept, setKept] = useState(false);   // a click keeps the serif until it's clicked again
  const landed = () => f.get() >= FOOT_SETTLED;
  const heat = () => { if (landed()) setHot(true); };
  const downAt = useRef(0);
  const keep = () => { if (landed() && performance.now() - downAt.current < 400) setKept((k) => !k); };   // a long press-and-hold is only a preview
  // a hint once the word has landed: it morphs to the serif and back by itself, so people know it changes
  const [hint, setHint] = useState(false);
  const hinted = useRef(false), hintT = useRef([]);
  useEffect(() => {
    const clear = () => { hintT.current.forEach(clearTimeout); hintT.current = []; };
    const un = f.on("change", (v) => {
      if (v < FOOT_SETTLED) { setHot(false); setKept(false); setHint(false); clear(); if (v < FOOT_SETTLED - 0.1) hinted.current = false; return; }
      if (hinted.current) return;
      hinted.current = true;
      hintT.current = [setTimeout(() => setHint(true), 450), setTimeout(() => setHint(false), 450 + 1300)];
    });
    return () => { un(); clear(); };
  }, [f]);
  const serif = hot || kept || hint;
  // the backdrop photos are large; decode them in idle time after load so the first time the footer shows
  // (and each crossfade after) doesn't stall a frame preparing them
  const bgRef = useRef(null);
  useEffect(() => {
    const idle = whenQuiet;
    let k = 0, stop = false;
    const step = () => { const imgs = bgRef.current?.querySelectorAll("img"); if (stop || !imgs || k >= imgs.length) return; imgs[k++].decode().catch(() => {}).finally(() => idle(step)); };
    idle(step);
    return () => { stop = true; };
  }, []);
  useEffect(() => { const c = animate(morph, serif ? 0 : 1, { duration: serif ? 0.5 : 0.45, ease: "linear" }); return () => c.stop(); }, [serif]);
  useEffect(() => { const up = () => setHot(false); addEventListener("pointerup", up); addEventListener("pointercancel", up); return () => { removeEventListener("pointerup", up); removeEventListener("pointercancel", up); }; }, []);
  return (
    <footer ref={ref} id="contact" className="foot-track" style={footH ? { height: footH } : undefined}>
      <div className="foot-stage" style={footH ? { height: footH } : undefined}>
        <div className="foot-bg" aria-hidden="true" ref={bgRef}>
          {FOOT_BG.map((src, i) => <FootBgImg key={i} src={src} className={footCls(i, n, prev)} />)}
        </div>
        {/* the wash: a grey gradient blended over the photos (multiply in dark, screen in light), so it darkens / lightens
            everything except the letters, which are pure white / black and leave the photo colour showing through */}
        {/* the wash: the page colour laid over the photos as a plain see-through gradient (alpha 1 at the top, .88 at
            38%, .22 at the foot: exactly what the old multiply / screen blend of a grey gradient gave), with the letters
            cut out of it as holes in an SVG mask, so the photo shows through them untouched. No blend mode: Safari
            re-blended the whole screen on every frame of the photo crossfades. The mask is redrawn only while letters move. */}
        <svg className="foot-knock" aria-hidden="true" width="100%" height="100%">
          <defs>
            <linearGradient id="fk-wash" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopOpacity="1" />
              <stop offset="0.38" stopOpacity="0.878" />
              <stop offset="1" stopOpacity="0.22" />
            </linearGradient>
            <mask id="fk-cut" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
              <rect width="100%" height="100%" fill="#fff" />
              {FOOT_WORD.map((l, i) => <FallLetter key={i} i={i} l={l} f={f} x={mid + lay.cx[i] * fs} base={base} fs={fs} vh={vp.h} m={morph} reduce={reduce} />)}
            </mask>
          </defs>
          <rect width="100%" height="100%" fill="url(#fk-wash)" mask="url(#fk-cut)" />
        </svg>
        <div className="foot-seam" aria-hidden="true" />

        <motion.div className="foot-ui">
          <motion.p className="foot-tag" style={{ top: tagTop, ...tagIn }}>Great ideas rarely come from just one discipline.</motion.p>
          <div className="foot-hit" aria-hidden="true"
            style={{ left: left - 12, top: base - fs * 0.85, width: wordW + 24, height: fs * 0.95 }}
            onPointerEnter={(e) => { if (e.pointerType === "mouse") heat(); }}
            onPointerLeave={(e) => { if (e.pointerType === "mouse") setHot(false); }}
            onPointerDown={() => { downAt.current = performance.now(); heat(); }}
            onClick={keep}
            onContextMenu={(e) => e.preventDefault()} />
          <motion.ul ref={linksRef} className="foot-links" aria-label="Disciplines" style={{ top: linksTop, left: Math.max(16, left), width: Math.min(vp.w - 32, wordW), ...linksIn }}>
            <li>/ Art direction</li><li>/ Creative strategy</li><li>/ UI/UX design</li><li>/ Motion</li><li>/ Digital experiences</li>
          </motion.ul>
          <motion.div className="foot-bottom" style={bottomIn}>
            <p className="foot-meta">Perth, Australia · <PerthTime /></p>
            <CopyEmail className="foot-mail" />
            <p className="foot-year"><SocialIcons /></p>
          </motion.div>
        </motion.div>
      </div>
    </footer>
  );
}
const ss3 = (t) => t * t * (3 - 2 * t);

/* ---------- page ---------- */
const IDLE_MS = 420;
const TRAIL_QUIET = 120;   // px from the top: no trail in the nav band (images would cover the menu and toggle)
// the site's content width: the screen, but never wider than 1728px (pentagram.com's max width; `--max` in template.html)
const MAX_W = 1728;
const capW = () => Math.min(innerWidth, MAX_W);
function calcDims() {
  const m = innerWidth < 700, W = capW();
  // phones: 3:4 portrait poster cards; desktop: capped at 80vh so card + caption + nav + bottom arrow breathe evenly
  const cw = m ? Math.min(innerWidth * 0.72, innerHeight * 0.39) : Math.min(W * 0.54, innerHeight * 0.8);
  const heroS = m ? 0.69 : 0.42;
  if (m && FULLW) {   // the landing window keeps exactly its old size; the "card" it opens into is now the whole screen
    const W0 = innerWidth, H0 = innerHeight, s = (heroS * cw) / W0;
    return { cw: W0, ch: H0, gap: 0, margin: 20, nameIdle: 0.96, heroS: s, heroH: (heroS * cw * (2 / 3)) / H0, box: cw, pw: Math.max(W0, H0 * 0.75), ph: Math.max(H0, W0 / 0.75), mobile: true, full: true };
  }
  return { cw, ch: m ? cw * (4 / 3) : cw * (2 / 3), gap: m ? innerWidth * 0.06 : W * 0.035, margin: m ? 20 : 26, nameIdle: m ? 0.96 : 0.55, heroS, heroH: m ? heroS * 0.5 : heroS, mobile: m };
}
function App() {
  const reduce = useReducedMotion();
  const initRoomRef = useRef(null);
  if (initRoomRef.current === null) {
    initRoomRef.current = DESKTOP_ROOMS
      ? (pendingTarget === "work" ? 1 : pendingTarget === "about" ? 2 : pendingTarget === "contact" ? 3 : 0)
      : 0;
  }
  const initRoom = initRoomRef.current;
  const [active, setActive] = useState(false);
  const [holding, setHolding] = useState(false);
  const [atTop, setAtTop] = useState(initRoom === 0);
  // scrolled away while the name was morphed: scroll takes over from there (no timed snap-back)
  const [fromMorph, setFromMorph] = useState(false);
  const fm = useMotionValue(0);
  const [inWork, setInWork] = useState(DESKTOP_ROOMS && initRoom === 1);
  const [idx, setIdx] = useState(() => returnIndex ?? 0);
  const origin = useRef({ x: innerWidth / 2, y: innerHeight / 2 });
  const idle = useRef(null);
  const activeRef = useRef(false);
  // the intro (see INTRO_S): fill = the loader's sweep 0 → 1, iv = the reveal 0 → 1
  const [intro, setIntro] = useState(() => !introPlayed && pendingTarget == null && currentRoute() === "/" && !matchMedia("(prefers-reduced-motion: reduce)").matches);
  const introRef = useRef(intro); introRef.current = intro;
  const fill = useMotionValue(intro ? 0 : 1), iv = useMotionValue(intro ? 0 : 1);
  // desktop & tablet 4-room viewport-stepping state (0: Landing, 1: Work, 2: About, 3: Footer)
  const roomPos = useMotionValue(initRoom);
  const roomTargetRef = useRef(initRoom);
  const roomAnimRef = useRef(null);
  const roomAnimStartRef = useRef(0);
  const aboutBoxRef = useRef(null);
  const [footActive, setFootActive] = useState(initRoom === 3);
  const [cueRoom, setCueRoom] = useState(initRoom);
  const aboutMidScroll = useMotionValue(0);   // 1 while About ("Read more") overflows and isn't at the bottom yet (hides bottom arrow over reading text)
  const syncAboutCue = () => {
    const box = aboutBoxRef.current;
    if (!box) { aboutMidScroll.set(0); return; }
    const maxInner = box.scrollHeight - box.clientHeight;
    aboutMidScroll.set(maxInner > 8 && box.scrollTop < maxInner - 8 ? 1 : 0);
  };
  useLayoutEffect(() => {
    if (!DESKTOP_ROOMS) return;
    document.documentElement.classList.add("dr-lock");
    lenis?.stop();
    window.scrollTo(0, 0);
    return () => {
      roomAnimRef.current?.stop();
      document.documentElement.classList.remove("dr-lock");
      lenis?.start();
    };
  }, []);
  useLayoutEffect(() => {   // before the first paint, so the corners never flash
    introPlayed = true;
    if (!intro) return;
    const root = document.documentElement;
    let stop = false, raf = 0; const ctl = [];
    root.dataset.intro = "load"; lenis?.stop();
    // the name waits, dim and unfilled, until what the reveal needs has arrived (the fonts and the first cover, decoded;
    // at least 0.5s, at most 6s). Then the fill sweeps straight through at one even pace (~1s) with no stops, and
    // hands over to the reveal, which slows down into place. All the waiting happens before the fill, never during it.
    const HOLD = 0.5, PASS_S = 1, t0 = performance.now();
    let go = null;
    const giveUp = setTimeout(() => { go ??= performance.now(); }, 6000);
    Promise.all([document.fonts ? document.fonts.ready.catch(() => {}) : null, decodeImg(WORK[0].src)])
      .then(() => { go ??= Math.max(performance.now(), t0 + HOLD * 1000); });
    const tick = (now) => {
      if (stop) return;
      const nf = go == null || now < go ? 0 : clamp01((now - go) / 1000 / PASS_S);
      fill.set(nf);
      if (nf < 1) { raf = requestAnimationFrame(tick); return; }
      root.dataset.intro = "reveal";
      const b = animate(iv, 1, { duration: INTRO_REVEAL_S, ease: INTRO_EASE }); ctl.push(b);
      b.then(() => { if (stop) return; delete root.dataset.intro; if (!DESKTOP_ROOMS) lenis?.start(); setIntro(false); });
    };
    raf = requestAnimationFrame(tick);
    return () => { stop = true; cancelAnimationFrame(raf); clearTimeout(giveUp); ctl.forEach((c) => c.stop()); delete root.dataset.intro; if (!DESKTOP_ROOMS) lenis?.start(); fill.set(1); iv.set(1); };
  }, []);
  const introUI = useTransform(iv, (v) => clamp01(v / 0.55));   // corners and tagline fade up over the first half of the reveal
  const nameMask = useTransform([fill, iv], ([f, v]) => {
    if (f >= 1 || v > 0) return "none";
    const x = lerp(-1, 101, f);   // a crisp edge sweeping left to right across both lines, through the letters
    return `linear-gradient(90deg, #000 ${(x - 0.4).toFixed(2)}%, rgba(0,0,0,.16) ${(x + 0.4).toFixed(2)}%)`;
  });
  const topRef = useRef(initRoom === 0 && pendingTarget == null);   // arriving back from a project mid-page: not "at the top", so the landing window can't reset the Work row
  const track = useRef(null);
  const scrollerRef = useMemo(() => (TOUCH ? { current: rootEl() } : undefined), []);
  const scrollContainer = scrollerRef ? { container: scrollerRef } : {};

  const { scrollYProgress: prog } = useScroll({ ...scrollContainer, target: track, offset: ["start start", "end end"] });
  const uScroll = useTransform(prog, (v) => v * (TRACK_VH - 100));           // scroll distance in vh
  const uRoom = useTransform(roomPos, (r) => (r <= 1 ? clamp01(r) * LAND_VH : LAND_VH + HOLD_VH + clamp01(r - 1) * EXIT_VH));
  const u = DESKTOP_ROOMS ? uRoom : uScroll;
  const pScroll = useTransform(uScroll, landP);   // landing → work
  const pRoom = useTransform(roomPos, (r) => clamp01(r));
  const p = DESKTOP_ROOMS ? pRoom : pScroll;
  const posTarget = useMotionValue(returnIndex ?? 0);                   // changed only by sideways input (or set to the project we came back from)
  const pos = useSpring(posTarget, { stiffness: 220, damping: 32, mass: 0.6 });
  // exit (0 → 1 after the hold): the entrance in reverse — caption blurs out, side cards tuck back behind the centre,
  // the mask closes to the small window while the photo zooms back to 115%, then the window blurs away for About
  const qScroll = useTransform(uScroll, (v) => pace(clamp01((v - LAND_VH - HOLD_VH) / EXIT_VH)));
  const qRoom = useTransform(roomPos, (r) => clamp01(r - 1));
  const q = DESKTOP_ROOMS ? qRoom : qScroll;
  const ss0 = (t) => t * t * (3 - 2 * t);
  const seg = (v, a, b) => ss0(clamp01((v - a) / (b - a)));
  const ss2 = (t) => t * t * t * (t * (6 * t - 15) + 10);   // smootherstep: eases in and out with no felt start or stop
  const seg2 = (v, a, b) => ss2(clamp01((v - a) / (b - a)));
  const [dims, setDims] = useState(() => calcDims());
  const dimsRef = useRef(dims); dimsRef.current = dims;
  const spread = useTransform([p, q], ([v, e]) => (reduce ? 1 : Math.min(clamp01((v - SP0) / (1 - SP0)), DESKTOP_ROOMS ? 1 - seg(e, 0, 0.38) : 1 - clamp01(e / X_FOLD))));
  // Continuous shrink from centre (1.0 → 0.22 with no flat shelf) + deep 56px blur + full evaporation before reaching the top
  const exitGeo = (e) => {
    if (reduce) return [1, 0];
    const c = DESKTOP_ROOMS ? seg(e, 0.04, 0.82) : clamp01((e - X_SHRINK) / (1 - X_SHRINK));
    return c <= 0 ? [1, 0] : [Math.max(0.002, lerp(1, DESKTOP_ROOMS ? 0.22 : 0.3, c)), c];
  };
  const exitW = useTransform(q, (e) => exitGeo(e)[0]);
  const exitInner = useTransform(q, (e) => (reduce ? 1 : lerp(1, HERO_ZOOM, seg(e, DESKTOP_ROOMS ? 0.04 : X_SHRINK, 0.62))));
  // Evaporate completely to 0 by q=0.76 while deeply blurred, so no smudged rectangle ever rides up into the nav
  const exitFade = useTransform(q, (e) => (dimsRef.current.full ? (e >= 0.985 ? 0 : 1) : DESKTOP_ROOMS ? 1 - seg2(e, 0.36, 0.76) : 1 - seg2(e, X_FADE, 0.97)));
  // Deep silky blur (0 → 56px) melts all edges & corners cleanly into air as it lifts
  const stripBlur = useTransform(q, (e) => { if (reduce || dimsRef.current.full) return "none"; const b = (DESKTOP_ROOMS ? seg2(e, 0.20, 0.78) * 56 : seg2(e, X_FADE - 0.05, 0.97) * 30); return b < 0.05 ? "none" : `blur(${b.toFixed(2)}px)`; });
  // phones (full): the whole-screen cover shrinks straight into the About portrait's place (size, place and corners on
  // one curve), the picture resizing to cover it, then gives way to the portrait waiting underneath
  const portraitEl0 = useRef(null);
  const fullGeo = (e) => {
    const D = dimsRef.current, c = fullS(e / W_END_FULL), el = portraitEl0.current;
    if (!D.full || c <= 0 || !el) return { x: 0, y: 0, sx: 1, sy: 1, ix: 1, iy: 1, px: 1, py: 1, r: "0px" };
    const T = el.getBoundingClientRect();
    const sx = lerp(1, T.width / D.cw, c), sy = lerp(1, T.height / D.ch, c), kk = Math.max(sx, sy), rr = lerp(0, 10, c);
    const P = Math.max((sx * D.cw) / D.pw, (sy * D.ch) / D.ph);   // the portrait, always just covering the frame: at the end it is exactly About's
    return { px: P / sx, py: P / sy, x: lerp(0, T.left + T.width / 2 - D.cw / 2, c), y: lerp(0, T.top + T.height / 2 - D.ch / 2, c), sx, sy, ix: kk / sx, iy: kk / sy, r: `${(rr / sx).toFixed(2)}px / ${(rr / sy).toFixed(2)}px` };
  };
  const fg = {
    on: useTransform(roomPos, (r) => (r > 0.9 && r < 2 ? 1 : 0)),
    x: useTransform(q, (e) => fullGeo(e).x), y: useTransform(q, (e) => fullGeo(e).y), sx: useTransform(q, (e) => fullGeo(e).sx), sy: useTransform(q, (e) => fullGeo(e).sy),
    ix: useTransform(q, (e) => fullGeo(e).ix), iy: useTransform(q, (e) => fullGeo(e).iy), px: useTransform(q, (e) => fullGeo(e).px), py: useTransform(q, (e) => fullGeo(e).py),
    // the picture in the frame becomes the portrait while the frame is travelling, and is done before About's text shows:
    // nothing changes once the section is there. The cover stays solid underneath, so the frame never thins out
    po: useTransform(q, (e) => { return fullS((e - 0.22) / 0.34); }), r: useTransform(q, (e) => fullGeo(e).r),
  };
  const uiOut = useTransform(q, (e) => seg(e, 0, DESKTOP_ROOMS ? 0.22 : 0.12));
  useEffect(() => { const r = () => setDims(calcDims()); addEventListener("resize", r); return () => removeEventListener("resize", r); }, []);
  const stripUpScroll = useTransform(uScroll, (v) => (v > U_FADE ? `${(U_FADE - v).toFixed(3)}vh` : "0vh"));
  // Desktop optically centres Work at 46% (-4vh lift from Landing's 50%) so caption + arrows + bottom cue breathe evenly;
  // stays anchored at -4vh while tucking & closing, then glides gently upward as it blurs away completely
  const workShiftY = useTransform(p, (v) => (dimsRef.current.mobile ? "0vh" : `${(-v * 4).toFixed(3)}vh`));
  const stripUpRoom = useTransform([p, qRoom], ([v, e]) => {
    const base = dimsRef.current.mobile ? 0 : -v * 4;
    const lift = e > 0.30 && !dimsRef.current.full ? -seg(e, 0.30, 0.88) * 38 : 0;
    return `${(base + lift).toFixed(3)}vh`;
  });
  const stripUp = DESKTOP_ROOMS ? stripUpRoom : stripUpScroll;
  useMotionValueEvent(posTarget, "change", (v) => setIdx(mod(v)));
  // in Work: from the photo being full size until the exit starts (the card cursor goes the moment you scroll out).
  // Read from the scroll itself: p stops changing once it reaches 1, so it can't tell when you leave.
  useMotionValueEvent(u, "change", (v) => { if (!DESKTOP_ROOMS) setInWork(landP(v) > 0.92 && v < LAND_VH + HOLD_VH + 0.5); });
  useMotionValueEvent(roomPos, "change", (r) => {
    if (!DESKTOP_ROOMS) return;
    setInWork(r > 0.92 && r < 1.04);
    setSection(r >= 2.5 ? "contact" : r >= 1.5 ? "about" : r >= 0.5 ? "work" : null);
    setCueRoom(Math.min(3, Math.max(0, Math.round(r))));
    if (roomTargetRef.current === 3 && r >= 2.35) setFootActive(true);
    else if (roomTargetRef.current < 3 || r < 2.22) setFootActive(false);
  });
  // phones: the header is white in both themes while a full-screen cover is behind it (html[data-on-photo], template.html). It turns
  // as the cover's top edge passes the header, on the way in and on the way out to About
  const photoOff = useRef(0);
  const syncOnPhoto = (r) => {
    const D = dimsRef.current, root = document.documentElement;
    let on = false;
    if (D.full && r > 0 && r < 2) {
      const g = r > 1 ? fullGeo(r - 1) : null;
      on = (g ? g.y + (D.ch * (1 - g.sy)) / 2 : (D.ch * (1 - lerp(D.heroH, 1, fullS(r / W_END_FULL)))) / 2) < 44;
    }
    if (on === (root.dataset.onPhoto === "true")) return;
    clearTimeout(photoOff.current);
    root.dataset.onPhoto = on;
    if (!on) photoOff.current = setTimeout(() => delete root.dataset.onPhoto, 400);   // the fade back is done
  };
  useMotionValueEvent(roomPos, "change", syncOnPhoto);
  useLayoutEffect(() => {
    let id = 0;
    // back from a project: it turns white at once, unseen, while the flying photo covers the header; never over the page itself
    const root = document.documentElement;
    const go = () => {
      const ph = document.querySelector(".glide-photo"), busy = ph || document.querySelector(".glide-veil");
      const c = ph && ph.getBoundingClientRect();
      if (busy && !(c && c.top < 12 && c.bottom > 80 && c.width > innerWidth * 0.94)) { id = setTimeout(go, 16); return; }
      root.toggleAttribute("data-photo-cut", !!ph);
      syncOnPhoto(roomPos.get());
      if (ph) id = setTimeout(() => root.removeAttribute("data-photo-cut"), 120);
    };
    go();
    return () => { clearTimeout(id); root.removeAttribute("data-photo-cut"); };
  }, [dims.full]);
  useLayoutEffect(() => () => { clearTimeout(photoOff.current); delete document.documentElement.dataset.onPhoto; }, []);
  const lastP = useRef(0);
  useMotionValueEvent(p, "change", (v) => {
    const top = v < 0.015;
    if (!top && topRef.current && k.get() < 0.98) { fm.stop(); fm.set(1); setFromMorph(true); }
    if (top && fm.get()) { fm.set(0); setFromMorph(false); }
    // scrolling back up after opening from the morph: let the morph go, easing the window onto the normal landing path,
    // so it closes straight to the landing state. It used to shrink to the morph's slit and then reopen at the top.
    if (fm.get() === 1 && !top && v < lastP.current - 0.001) {
      animate(fm, 0, { duration: 0.6, ease: [0.4, 0, 0.2, 1] }); animate(k, 1, { duration: 0.6, ease: [0.4, 0, 0.2, 1] });
      setFromMorph(false);
    }
    lastP.current = v;
    topRef.current = top; setAtTop(top);
    if (!top && activeRef.current) { activeRef.current = false; setActive(false); emit(-9999, -9999); }
    if (!top) document.documentElement.removeAttribute("data-hero-hover");
  });

  // landing → work, all scroll-linked
  // k = 1 when calm (frame between the lines), 0 in the morph state (lines together, full size)
  const k = useMotionValue(1);
  const morphOn = (active || holding) && atTop;
  useEffect(() => {
    if (fromMorph) return;   // the name stays as it was while it scrolls away; the window opens on its own (below)
    const c = animate(k, morphOn ? 0 : 1, { duration: morphOn ? 0.5 : 0.38, ease: [0.65, 0, 0.35, 1] }); return () => c.stop();
  }, [morphOn, fromMorph]);
  // press and hold anywhere on the landing: morph; keep pressing and move to draw the trail (mouse / pen only: on
  // phones and tablets the name stays as it is, no paper morph)
  useEffect(() => {
    const down = (e) => {
      if (e.button > 0 || introRef.current || !topRef.current) return;
      if (heroHitRef.current(e.clientX, e.clientY)) { document.documentElement.toggleAttribute("data-hero-press", true); return; }
      if (e.pointerType === "touch" || e.target.closest("a, button")) return;
      setHolding(true);
    };
    const up = () => { setHolding(false); document.documentElement.removeAttribute("data-hero-press"); };
    addEventListener("pointerdown", down); addEventListener("pointerup", up); addEventListener("pointercancel", up); addEventListener("blur", up);
    return () => { removeEventListener("pointerdown", down); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); removeEventListener("blur", up); };
  }, []);
  const nameScale = useTransform([k, iv], ([kk, v]) => lerp(1, dimsRef.current.nameIdle, kk) * lerp(INTRO_S, 1, v));   // scroll never moves or resizes the name
  const wEnd = () => (dimsRef.current.full ? W_END_FULL : W_END);
  const cardScaleRaw = useTransform(p, (v) => lerp(dimsRef.current.heroS, 1, clamp01(v / wEnd())));
  // push each line clear of the frame; divided by the name's own scale because the lines live inside it
  const lineShift = useTransform([nameScale, k, iv], ([ns, kk, v]) => (kk * v * (dimsRef.current.heroH * dimsRef.current.ch / 2 + dimsRef.current.margin)) / ns);
  const topY = useTransform(lineShift, (v) => -v);
  const botY = lineShift;
  // one scroll value drives both: the window opens (0–65%) while the photo settles 115% → 100% (45–100%)
  const ss = (t) => t * t * (3 - 2 * t);
  const open = useTransform(p, (v) => clamp01(v / wEnd()));
  const heroScale = useTransform([k, fm], ([kk, f]) => lerp(0.86 + 0.14 * kk, 1, f));   // only the cursor morph shrinks it; scrolling never scales the frame
  // the window: its share of the card (w × h) and corner radius, from the scroll, the cursor morph and the intro
  const heroGeo = (o, kk, f, v) => {
    // phones, full screen: an S, so the window stays between the name's lines until the name has faded, then opens
    const s = dimsRef.current.full ? fullS(o) : clamp01(o);   // linear in scroll: the whole move shares one curve (landP)
    const { heroS, heroH } = dimsRef.current;
    // visible window as a share of the full card; on phones, smoothly unfolds from tight 3:2 landscape (heroS × heroH) into full 3:4 portrait (1 × 1)
    const w = lerp(heroS, 1, s) * lerp(lerp(INTRO_S, 1, v), 1, f);
    const hBase = lerp(heroH, 1, s) * lerp(lerp(INTRO_S, 1, v), 1, f);
    // from the morph (f = 1) the window starts as a closed slit between the lines and opens up: same reveal, no fade-in.
    // f eases back to 0 when scrolling up, blending onto the normal path
    const h = lerp(hBase * v, s, f);
    const r0 = dimsRef.current.full ? lerp(10, 0, s * s) : 10;   // phones: the window loses its corners as it becomes the screen
    return [Math.max(w, 0.002), Math.max(h, 0.002), lerp(r0 / (0.86 + 0.14 * kk), r0, f)];
  };
  const heroW = useTransform([open, k, fm, iv], (a) => heroGeo(...a)[0]);
  const heroH = useTransform([open, k, fm, iv], (a) => heroGeo(...a)[1]);
  // the box is scaled, so its radius is divided back out per axis (the same corner the old inset() clip drew)
  const heroR = useTransform([open, k, fm, iv], (a) => { const [w, h, r] = heroGeo(...a); return `${(r / w).toFixed(2)}px / ${(r / h).toFixed(2)}px`; });
  const heroOp = useTransform([p, k, fm, iv], ([pp, kk, f, v]) => (pp >= wEnd() + 0.005 ? 0 : (f > 0.001 ? 1 : kk) * clamp01(v / 0.2)));   // in the intro the window fades in from its first sliver, never a bare line            // the frame carries the reveal, then hands over
  // mask opening: photo starts zoomed in and settles to 1:1 as the frame reaches full size
  const heroInner = useTransform([open, iv], ([o, v]) => (reduce ? 1 : (dimsRef.current.full ? 1 : lerp(HERO_ZOOM, 1, ss(clamp01((o - 0.45) / 0.55)))) * lerp(1.12, 1, v)));   // in the intro the photo settles as the window opens
  const heroWin = {
    sx: heroW, sy: heroH, r: heroR,
    ix: useTransform([heroInner, heroW], ([i, w]) => i / w), iy: useTransform([heroInner, heroH], ([i, h]) => i / h),   // counter-scale: the photo keeps its size
  };
  const stripOp = useTransform(p, (v) => (v >= SP0 ? 1 : 0));   // the row is on early (under the frame), its centre card waits for the swap
  const centreOff = useTransform(p, (v) => (v < wEnd() + 0.005 ? 1 : 0));   // swaps in exactly under the full-size frame, same photo
  // name clears quickly as the frame starts to grow: eased fade with a light blur
  const nameFade = useTransform(p, (v) => { const t = dimsRef.current.full ? clamp01(v / 0.12) : clamp01((v - 0.06) / 0.2); return t * t * (3 - 2 * t); });
  const nameOp = useTransform(nameFade, (f) => 1 - f);
  const nameBlur = "none";   // desktop too now (RV: gentle trackpad scrolling on the landing lagged): the fade alone   // touch: the fade alone (Safari redrew the blur every frame) // no filter at rest keeps text crisp
  const tagOp = useTransform([p, introUI], ([v, u]) => clamp01(1 - v / 0.12) * u);
  const cuePE = useTransform(tagOp, (v) => (v > 0.2 ? "auto" : "none"));
  const cardScale = cardScaleRaw;
  const cardRadius = useTransform(p, (v) => (dimsRef.current.full ? 0 : lerp(10, 14, clamp01(v / wEnd()))));
  // the card window's corner: the card's own radius, then the closing window's, divided back out of its scale
  const exitR = useTransform([q, cardRadius], ([e, r]) => { const [w, c] = exitGeo(e); return `${((c > 0 ? lerp(14, 10, c) : r) / w).toFixed(2)}px`; });
  const bgOp = useTransform([p, q], ([v, e]) => clamp01((v - SP0) / 0.6) * (DESKTOP_ROOMS ? 1 - seg(e, 0.18, 0.68) : 1 - clamp01((e - 0.25) / 0.6)));   // full-screen Work backdrop cools smoothly into --bg as Work closes & blurs
  const uiOp = useTransform([p, uiOut], ([v, o]) => clamp01((v - 0.86) / 0.11) * (1 - o));
  const uiY = useTransform([p, uiOut], ([v, o]) => (reduce ? 0 : lerp(16, 0, clamp01((v - 0.86) / 0.11)) - o * 10));
  const uiBlur = "none";
  // About eases in the same way the name left: from a light blur, rising slightly
  const aboutInner = useRef(null);
  // a soft page-coloured shade behind the nav, only while About's text scrolls underneath it
  const [shade, setShade] = useState(false);
  // which menu item is "selected": the section filling the middle of the screen (Work only while its row is showing)
  const [section, setSection] = useState(() => (DESKTOP_ROOMS ? (initRoom === 3 ? "contact" : initRoom === 2 ? "about" : initRoom === 1 ? "work" : null) : null));
  const inWorkNow = useRef(false); inWorkNow.current = inWork;
  useEffect(() => { if (!DESKTOP_ROOMS) setSection((s) => (s === "about" || s === "contact" ? s : inWork ? "work" : null)); }, [inWork]);
  useEffect(() => {
    if (DESKTOP_ROOMS) return;
    let raf = 0;
    const check = () => {
      raf = 0;
      const a = document.getElementById("about"), f = document.getElementById("contact"); if (!a) return;
      // the shade under the nav only once About's text actually reaches the nav: at rest (all of it in view, just below
      // the nav) it stays off, so the ABOUT label isn't washed out by the fade
      const r = a.getBoundingClientRect(), c = (a.querySelector(".about-inner") || a).getBoundingClientRect();
      // …and never over Work or the footer: there it drew a dark strip across their coloured backgrounds (RV)
      const ft = f ? f.getBoundingClientRect().top : Infinity;
      setShade(c.top < 76 && r.bottom > 64 && ft > 64 && !inWorkNow.current);
      const mid = vpH() * 0.5;
      setSection(f && f.getBoundingClientRect().top < mid ? "contact" : r.top < mid ? "about" : inWorkNow.current ? "work" : null);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(check); };
    const host = scrollHost();
    check(); host.addEventListener("scroll", onScroll, { passive: true }); addEventListener("resize", onScroll);
    return () => { cancelAnimationFrame(raf); host.removeEventListener("scroll", onScroll); removeEventListener("resize", onScroll); };
  }, []);
  const [storyOpen, setStoryOpen] = useState(false);   // the rest of the story opens on Read more
  // desktop: the story is cut off level with the bottom of the portrait, Read more sitting right where the photo ends;
  // opening it lets the text run on and pushes everything below down. storyFit = the text height that fits (null = no cut)
  const storyBody = useRef(null), portraitEl = useRef(null), storyBtn = useRef(null);
  const [storyFit, setStoryFit] = useState(null);
  useLayoutEffect(() => {
    const mq = matchMedia("(min-width: 701px)");
    const measure = () => {
      const b = storyBody.current, f = portraitEl.current, t = storyBtn.current;
      if (!mq.matches || !b || !f || !t) return setStoryFit(null);
      const bt = t.getBoundingClientRect(), fit = f.getBoundingClientRect().bottom - b.getBoundingClientRect().top - (bt.height + parseFloat(getComputedStyle(t).marginTop));
      setStoryFit(b.scrollHeight > fit + 4 ? { fit: Math.max(0, Math.floor(fit)), full: b.scrollHeight } : null);
    };
    measure();
    const ro = new ResizeObserver(measure); [portraitEl.current, storyBody.current?.parentElement].forEach((el) => el && ro.observe(el));
    addEventListener("resize", measure);
    mq.addEventListener("change", measure); document.fonts?.ready.then(measure);
    return () => { ro.disconnect(); removeEventListener("resize", measure); mq.removeEventListener("change", measure); };
  }, []);
  // scroll-linked animations measure the page on resize; when content changes height (e.g. Read more), re-measure
  useEffect(() => {
    let h = document.body.scrollHeight, raf = 0;
    const ro = new ResizeObserver(() => {
      if (document.body.scrollHeight === h) return;
      h = document.body.scrollHeight;
      cancelAnimationFrame(raf); raf = requestAnimationFrame(() => dispatchEvent(new Event("resize")));
    });
    ro.observe(document.body);
    return () => { ro.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  const { scrollYProgress: aboutInRaw } = useScroll({ ...scrollContainer, target: aboutInner, offset: ["start end", "start 0.35"] });
  // About rises smoothly from below once Work has closed & blurred in the centre (1.36 → 2.00), then glides 0 → -100vh above Footer (2 → 3)
  const aboutInRoom = useTransform(roomPos, (r) => (r <= 2 ? (dimsRef.current.full ? clamp01((r - 1 - W_END_FULL) / 0.11) : clamp01((r - 1.32) / 0.46)) : 1));   // phones: once the frame is already the portrait
  const aboutIn = DESKTOP_ROOMS ? aboutInRoom : useTouchSoft(aboutInRaw);
  // About rises on the same smootherstep curve as Work dissolves, so the two read as one motion
  const ab = (v) => { if (dimsRef.current.full) return v;   // phones: the text comes in on the landed frame exactly as a project's title does on the way in
    const t = clamp01((v - 0.02) / 0.93); return t * t * t * (t * (6 * t - 15) + 10); };
  const aboutOp = useTransform(aboutIn, (v) => ab(v));
  // touch: no rise. Safari scrolls the page on its own thread and a scroll-linked offset lands a frame behind it, so
  // the text visibly shook against the page when scrolling up and down here; the fade alone carries the entrance
  const aboutY = 0;   // no extra rise: About moves exactly with the page, so the hand-over gap stays even
  const aboutBlur = "none";   // crisp typography as About glides smoothly into frame
  // the portrait opens like the landing window as About glides up from below the vanishing Work blur into centre frame
  const split = useRef(null);
  const { scrollYProgress: pInRaw } = useScroll({ ...scrollContainer, target: split, offset: ["start end", "start 0.25"] });
  const pInRoom = useTransform(roomPos, (r) => (r <= 2 ? clamp01((r - 1.38) / 0.60) : 1));
  const pIn = DESKTOP_ROOMS ? pInRoom : useTouchSoft(pInRaw);
  // 4-room continuous vertical stack (Desktop & Tablet): same 1.35s timing across every transition
  const stageVis = useTransform(roomPos, (r) => (r >= 1.995 ? "hidden" : "visible"));
  const stagePE = useTransform(roomPos, (r) => (r < 1.35 ? "auto" : "none"));
  const aboutLayerY = useTransform(roomPos, (r) => {
    if (r <= 2 && dimsRef.current.full) return "0vh";   // phones: About waits in place, so the cover can land exactly on the portrait
    if (r <= 2) {
      const t = Math.pow(clamp01((r - 1.32) / 0.68), 1.25);
      return `${((1 - t) * 100).toFixed(3)}vh`;
    }
    return `${((2 - r) * 100).toFixed(3)}vh`;
  });
  // Gently fade About's top 96px only while gliding upward past the fixed nav bar (2 → 3), so About never collides with WORK / ABOUT / CONTACT
  const aboutNavMask = useTransform(roomPos, (r) => (r > 2.01 ? "linear-gradient(to bottom, transparent 0px, transparent 52px, #000 100px)" : "none"));
  const aboutVis = useTransform(roomPos, (r) => (r <= (dimsRef.current.full ? 1.01 : 1.30) || r >= 2.995 ? "hidden" : "visible"));
  const aboutPE = useTransform(roomPos, (r) => (r > 1.55 && r < 2.45 ? "auto" : "none"));
  const footLayerY = useTransform(roomPos, (r) => `${((1 - clamp01(r - 2)) * 100).toFixed(3)}vh`);
  const footVis = useTransform(roomPos, (r) => (r <= 2.005 ? "hidden" : "visible"));
  const footPE = useTransform(roomPos, (r) => (r > 2.45 ? "auto" : "none"));
  // Unified bottom-center arrow cue: visible at rest in Rooms 0, 1, 2; fades out smoothly mid-transition, in Footer, or mid-story in expanded About
  const roomCueOp = useTransform([roomPos, introUI, aboutMidScroll], ([r, iu, mid]) => {
    if (r > 2.15) return 0;
    const d0 = clamp01(1 - Math.abs(r - 0) / 0.14) * iu;
    const d1 = clamp01(1 - Math.abs(r - 1) / 0.14);
    const d2 = clamp01(1 - Math.abs(r - 2) / 0.14) * (1 - mid);
    return Math.max(d0, d1, d2);
  });
  const roomCuePE = useTransform(roomCueOp, (v) => (v > 0.35 ? "auto" : "none"));
  useEffect(() => {
    if (!DESKTOP_ROOMS) return;
    const id = setTimeout(syncAboutCue, 430);
    syncAboutCue();
    addEventListener("resize", syncAboutCue);
    return () => { clearTimeout(id); removeEventListener("resize", syncAboutCue); };
  }, [storyOpen, storyFit]);
  // done like the landing window: an inner window scaled to the visible share, with the photo counter-scaled inside, so
  // it all runs on the GPU. (An animated clip-path re-drew the portrait, and with it the whole blurred About block,
  // every frame: the pause near the end of Work → About.) The figure itself stays unscaled: the story is measured off it.
  const portraitS = useTransform(pIn, (v) => (reduce || dimsRef.current.full || v >= 0.65 ? 1 : lerp(HERO_S, 1, ss(clamp01(v / 0.65)))));
  const portraitR = useTransform(portraitS, (s) => `${(10 / s).toFixed(2)}px`);   // corners stay 10px on screen while it grows
  const portraitZoom = useTransform([pIn, portraitS], ([v, s]) => (reduce || dimsRef.current.full ? 1 : lerp(HERO_ZOOM, 1, ss(clamp01((v - 0.45) / 0.55))) / s));

  // the calm landing window (the photo between the two name lines): its visible part is the frame's middle HERO_S
  const heroHit = (x, y) => {
    if (!topRef.current || k.get() < 0.98) return false;
    const f = document.querySelector(".hero-frame"); if (!f) return false;
    const r = f.getBoundingClientRect(), mx = (r.width * (1 - dimsRef.current.heroS)) / 2, my = (r.height * (1 - dimsRef.current.heroH)) / 2;
    return x > r.left + mx && x < r.right - mx && y > r.top + my && y < r.bottom - my;
  };
  const heroHitRef = useRef(heroHit); heroHitRef.current = heroHit;
  useEffect(() => {
    const move = (e) => {
      if (!topRef.current || introRef.current || e.pointerType === "touch") return;   // no trail on touch screens (nor during the intro)
      // over the calm photo: it stays put (no trail, no morph) so it can be clicked into Work
      const onHero = heroHitRef.current(e.clientX, e.clientY);
      document.documentElement.toggleAttribute("data-hero-hover", onHero);
      if (onHero) { emit(-9999, -9999); return; }
      // quiet zone: heading for the nav / corners, the trail stops laying new images and lets the last ones fade
      if (e.clientY < TRAIL_QUIET || e.target.closest?.(".nav, .menu-ink")) { emit(-9999, -9999); return; }
      if (!activeRef.current) { origin.current = { x: e.clientX, y: e.clientY }; activeRef.current = true; setActive(true); }
      clearTimeout(idle.current);
      idle.current = setTimeout(() => { activeRef.current = false; setActive(false); }, IDLE_MS);
      emit(e.clientX, e.clientY);
    };
    const leave = () => { clearTimeout(idle.current); activeRef.current = false; setActive(false); emit(-9999, -9999); };
    addEventListener("pointermove", move);   // mouse / pen only: phones and tablets have no trail (and no paper morph)
    document.addEventListener("pointerleave", leave);
    addEventListener("blur", leave);
    return () => { removeEventListener("pointermove", move); document.removeEventListener("pointerleave", leave); removeEventListener("blur", leave); };
  }, []);

  // 4-room viewport-stepping controller (Desktop & Tablet): ONE uniform curve and rhythm across all 4 rooms
  const ROOM_1_S = 1.35;
  const goToRoom = (target) => {
    const next = Math.max(0, Math.min(3, Math.round(target)));
    const cur = roomPos.get();
    roomTargetRef.current = next;
    roomAnimRef.current?.stop();
    if (next === 2 && cur < 1.5 && aboutBoxRef.current) aboutBoxRef.current.scrollTop = 0;
    if (next !== 2) setShade(false);
    else if (aboutBoxRef.current) { setShade(aboutBoxRef.current.scrollTop > 16); syncAboutCue(); }
    if (next < 3) setFootActive(false);
    if (Math.abs(next - cur) < 0.002) {
      roomPos.set(next);
      if (next === 3) setFootActive(true);
      return;
    }
    const dist = Math.abs(next - cur);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dur = reduced ? 0.2 : dist <= 1.05 ? Math.max(0.45, ROOM_1_S * Math.sqrt(dist)) : ROOM_1_S + (dist - 1) * 0.22;
    roomAnimStartRef.current = performance.now();
    roomAnimRef.current = animate(roomPos, next, {
      duration: dur,
      ease: reduced ? EASE_OUT : openEase,
      onComplete: () => {
        roomAnimRef.current = null;
        if (roomTargetRef.current === 3) setFootActive(true);
      },
    });
  };
  const goToRoomRef = useRef(goToRoom); goToRoomRef.current = goToRoom;

  // clicks that open the photo into Work (and back up): a slow, even glide that eases in and out, so the photo is seen
  // opening rather than snapping open. Longer trips take longer: ~2.6s from the landing, less from part-way down.
  const scrollToVh = (vh) => {
    if (DESKTOP_ROOMS) { goToRoom(vh > 0 ? 1 : 0); return; }
    const el = track.current; if (el) (getY() <= trackY(el, LAND_VH) + 2 ? openWorkTo : glideTo)(trackY(el, vh));
  };
  const settle = () => posTarget.set(Math.round(posTarget.get()));
  const go = (d) => posTarget.set(Math.round(posTarget.get()) + d);
  // pressing PREV / NEXT again and again in the same spot: the row is still sliding under the pointer, so a quick
  // repeat can land on the gap (which used to glide off to the landing / About) or on the centre card (which opened
  // it). Within 1.2s of the last pick, any click on that same side of the screen takes another step the same way —
  // but only while the row is still sliding. Once it has come to rest, a click does what the cursor says: the View
  // card opens (RV: "when I click it goes to the next one instead", with the projects standing still).
  const lastPick = useRef(null), lastDown = useRef({ x: -1e4, y: -1e4 });
  const sliding = () => Math.abs(pos.get() - posTarget.get()) > 0.08;
  const repeatPick = (e) => {
    const l = lastPick.current;
    if (!l || !sliding() || performance.now() - l.t > 1200 || Math.sign(e.clientX - innerWidth / 2) !== l.d) return false;
    l.t = performance.now(); go(l.d); return true;
  };
  const pick = (i) => {
    const d = Math.round(wrapD(i - posTarget.get()));
    const l = lastPick.current, near = l && sliding() && performance.now() - l.t < 1200 && Math.sign(lastDown.current.x - innerWidth / 2) === l.d;
    if (inWorkRef.current && near) { l.t = performance.now(); go(l.d); return; }
    if (d !== 0 && inWorkRef.current) lastPick.current = { t: performance.now(), d: Math.sign(d) };
    if (d === 0 && inWorkRef.current) openProject(WORK[i], document.querySelector(`.card[data-i="${i}"]`));   // the centre card opens into its project page
    else if (midRef.current) { go(d); scrollToVh(LAND_VH); }   // on the way down to Work: glide the rest of the way in, on that project
    else go(d);
  };
  const inWorkRef = useRef(false); inWorkRef.current = inWork;
  // between the landing and Work (the photo opening out into the row), not yet settled in either
  const midRef = useRef(false); midRef.current = !atTop && !inWork && u.get() < LAND_VH;
  const step = () => (dimsRef.current.full ? dimsRef.current.cw : dimsRef.current.cw * SIDE + dimsRef.current.gap);

  // sideways wheel / trackpad swipe moves the row; vertical scroll is left alone for the page
  useEffect(() => {
    // one axis per gesture (RV: "the projects are drifting"): a trackpad's up/down swipe carries a little sideways
    // movement, and its fading tail is often all sideways, which nudged the row off centre and back. A gesture is
    // sideways only if it starts clearly sideways, and the row doesn't move until it has travelled 12px that way.
    let t, start = null, acc = 0, axis = null, lastT = 0, travel = 0;
    const wheel = (e) => {
      if (!inWorkRef.current) return;
      const now = performance.now();
      if (now - lastT > 180) { axis = null; travel = 0; }
      lastT = now;
      const dx = e.deltaX || (e.shiftKey ? e.deltaY : 0), dy = e.shiftKey ? 0 : e.deltaY;
      if (axis === null && Math.abs(dx) + Math.abs(dy) >= 1) axis = Math.abs(dx) > Math.abs(dy) * 1.5 ? "x" : "y";
      if (axis !== "x" || Math.abs(dx) < 0.5) return;
      e.preventDefault();
      travel += dx;
      if (Math.abs(travel) < 12) return;
      if (start === null) { start = Math.round(posTarget.get()); acc = 0; }
      acc += dx / step();
      posTarget.set(start + Math.max(-1.15, Math.min(1.15, acc)));        // row follows the swipe live
      clearTimeout(t);
      t = setTimeout(() => {                                            // one swipe = one project
        posTarget.set(Math.abs(acc) < 0.12 ? start : start + Math.sign(acc));
        start = null;
      }, 160);
    };
    addEventListener("wheel", wheel, { passive: false });
    return () => removeEventListener("wheel", wheel);
  }, []);
  // drag / swipe on the row (multi-touch protected + velocity flick support)
  const drag = useRef(null);
  const onDown = (e) => {
    lastDown.current = { x: e.clientX, y: e.clientY };
    if (!inWorkRef.current || drag.current) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), p: posTarget.get(), moved: false };
  };
  const onMove = (e) => {
    const d = drag.current; if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(e.clientY - d.y)) { d.moved = true; e.currentTarget.setPointerCapture?.(e.pointerId); }
    if (d.moved) posTarget.set(d.p - dx / step());
  };
  const draggedAt = useRef(0);
  const onUp = (e) => {
    const d = drag.current; if (!d || (e && e.pointerId !== d.id)) return;
    drag.current = null;
    if (d.moved) {
      draggedAt.current = performance.now();
      const v = posTarget.get(), dir = Math.sign(v - d.p);
      const vel = e ? Math.abs(e.clientX - d.x) / Math.max(1, performance.now() - d.t) : 0;
      posTarget.set(Math.abs(v - d.p) > 0.15 || vel > 0.25 ? Math.round(d.p) + (Math.round(v - d.p) || dir) : Math.round(d.p));
    }
  };
  // pip hover tooltip (initial 180ms delay; skips delay + animation when moving directly to an adjacent pip)
  const [pipTip, setPipTip] = useState({ i: null, on: false, instant: false, x: "50%" });
  const pipTimer = useRef(0);
  useEffect(() => () => clearTimeout(pipTimer.current), []);
  const pipEnter = (j, e) => {
    if (e.pointerType !== "mouse") return;
    const btn = e.currentTarget, wrap = btn.closest(".pips-wrap");
    const br = btn.getBoundingClientRect(), wr = wrap?.getBoundingClientRect();
    const x = wr ? `${(br.left + br.width / 2 - wr.left).toFixed(1)}px` : "50%";
    clearTimeout(pipTimer.current);
    setPipTip((cur) => {
      if (cur.on) return { i: j, on: true, instant: true, x };
      pipTimer.current = setTimeout(() => setPipTip({ i: j, on: true, instant: false, x }), 180);
      return { ...cur, i: j, x, instant: false };
    });
  };
  const pipLeave = () => { clearTimeout(pipTimer.current); setPipTip((cur) => ({ ...cur, on: false, instant: false })); };
  const onClickCapture = (e) => { if (drag.current?.moved || performance.now() - draggedAt.current < 250) e.stopPropagation(); };
  // in Work, a tap on empty space (not a card, arrow or link) glides back up to the landing; the scroll-linked
  // reveal plays in reverse on the way, so the card closes back into the window between the names
  const backHome = (e) => {
    if (heroHit(e.clientX, e.clientY)) { scrollToVh(LAND_VH); return; }   // landing: the photo opens into Work
    if (midRef.current && !e.target.closest("button, a")) { const f = document.querySelector(".hero-frame, .card[data-centre=\"true\"]"); const r = f && f.getBoundingClientRect();
      if (r && e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) { scrollToVh(LAND_VH); return; } }   // …and so does it on the way down
    if (!inWorkRef.current || performance.now() - draggedAt.current < 250) return;
    if (e.target.closest("button, a, .work-ui")) return;
    if (repeatPick(e)) return;   // a quick repeat of PREV / NEXT that landed in the gap
    if (e.clientY >= innerHeight / 2) {   // bottom half (the down arrow): on to About, at the same gentle pace
      if (DESKTOP_ROOMS) { goToRoom(2); return; }
      const y = aboutRest(); if (y == null) return;
      return glideTo(y);
    }
    if (DESKTOP_ROOMS) { goToRoom(0); return; }
    openWorkTo(0);   // back to the landing at the same speed and curve as the click in (RV: "same as the entry")
  };
  useEffect(() => {
    if (!inWork) return;
    const key = (e) => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); };
    addEventListener("keydown", key); return () => removeEventListener("keydown", key);
  }, [inWork]);

  // Desktop & Tablet 4-room viewport stepping: wheel (trackpad 120Hz inertia-safe + mouse wheel), tablet touch swipe, and keyboard
  useEffect(() => {
    if (!DESKTOP_ROOMS) return;
    let axis = null, lastWheel = 0, accY = 0;
    let locked = false, lockDir = 0, lastAbs = 0, accOpp = 0;
    let edgePauseUntil = 0;

    const blocked = () => introRef.current
      || document.documentElement.classList.contains("menu-open")
      || document.documentElement.classList.contains("lb-open")
      || document.documentElement.classList.contains("embed-open");

    const onWheel = (e) => {
      if (blocked()) return;
      const now = performance.now();
      const mult = e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? vpH() : 1;
      const dx = (e.deltaX || (e.shiftKey ? e.deltaY : 0)) * mult;
      const dy = (e.shiftKey ? 0 : e.deltaY) * mult;
      const adx = Math.abs(dx), ady = Math.abs(dy);

      if (now - lastWheel > 220) {
        axis = null; accY = 0; locked = false; lockDir = 0; lastAbs = 0; accOpp = 0;
      }
      lastWheel = now;

      if (axis === null && adx + ady >= 1) {
        axis = adx > ady * 1.4 && (inWorkRef.current || !!e.target?.closest?.(".logo-marquee")) ? "x" : "y";
      }
      if (axis !== "y" || ady < 0.4) return;

      const dir = Math.sign(dy);
      const curTarget = roomTargetRef.current;

      // Room 2 (About): allow native internal scroll when expanded ("Read more") or viewport is shorter than content
      const box = aboutBoxRef.current;
      if (!locked && curTarget === 2 && Math.abs(roomPos.get() - 2) < 0.04 && box) {
        const maxInner = box.scrollHeight - box.clientHeight;
        if (maxInner > 4) {
          const atTopEdge = box.scrollTop <= 1;
          const atBotEdge = box.scrollTop >= maxInner - 1;
          if ((dir < 0 && !atTopEdge) || (dir > 0 && !atBotEdge)) {
            edgePauseUntil = now + 260;
            accY = 0;
            if (!box.contains(e.target)) { e.preventDefault(); box.scrollTop += dy; }
            return;
          }
          if (now < edgePauseUntil) {
            e.preventDefault();
            edgePauseUntil = now + 180;
            return;
          }
        }
      }

      e.preventDefault();

      if (locked) {
        if (dir !== lockDir) {
          accOpp += ady;
          if (accOpp >= 14) {
            const next = Math.max(0, Math.min(3, curTarget + dir));
            if (next !== curTarget) {
              goToRoomRef.current(next);
              lockDir = dir; lastAbs = ady; accOpp = 0; accY = 0;
            }
          }
          return;
        }
        accOpp = 0;
        const sinceStart = now - roomAnimStartRef.current;
        // Ignore macOS 120Hz inertia bumps (e.g. 1 -> 3); only accept a clearly fresh strong push after 650ms
        if (sinceStart > 650 && ady > Math.max(22, lastAbs * 1.85 + 10)) {
          const next = Math.max(0, Math.min(3, curTarget + dir));
          if (next !== curTarget) {
            goToRoomRef.current(next);
            lockDir = dir; lastAbs = ady; accY = 0;
            return;
          }
        }
        lastAbs = ady;
        return;
      }

      if (accY && Math.sign(accY) !== dir) accY = 0;
      accY += dy;
      if (Math.abs(accY) >= 16) {
        const next = Math.max(0, Math.min(3, curTarget + dir));
        accY = 0;
        if (next !== curTarget) {
          goToRoomRef.current(next);
          locked = true; lockDir = dir; lastAbs = ady; accOpp = 0;
        }
      }
    };

    // Keyboard stepping (Arrows, PageUp/PageDown, Space, Home, End)
    const onKey = (e) => {
      if (blocked() || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || document.activeElement?.isContentEditable) return;
      let dir = 0, target = null;
      if (e.key === "ArrowDown" || e.key === "PageDown") dir = 1;
      else if (e.key === "ArrowUp" || e.key === "PageUp") dir = -1;
      else if (e.key === " ") {
        if (tag === "BUTTON" || tag === "A") return;
        dir = e.shiftKey ? -1 : 1;
      } else if (e.key === "Home") target = 0;
      else if (e.key === "End") target = 3;
      else return;

      const cur = roomTargetRef.current;
      if (dir !== 0 && cur === 2 && aboutBoxRef.current) {
        const box = aboutBoxRef.current, maxInner = box.scrollHeight - box.clientHeight;
        if (maxInner > 4) {
          if (dir > 0 && box.scrollTop < maxInner - 2) return;
          if (dir < 0 && box.scrollTop > 2) return;
        }
      }
      e.preventDefault();
      goToRoomRef.current(target != null ? target : cur + dir);
    };

    // Touch swipes on phones & tablets (respects horizontal Work carousel drags & native vertical scroll inside About)
    let touchStart = null;
    const onTouchStart = (e) => {
      if (blocked() || e.touches.length !== 1) return;
      const t = e.touches[0];
      const box = aboutBoxRef.current;
      const inAbout = roomTargetRef.current === 2 && Math.abs(roomPos.get() - 2) < 0.06 && box;
      const maxInner = inAbout ? Math.max(0, box.scrollHeight - box.clientHeight) : 0;
      touchStart = {
        x: t.clientX, y: t.clientY, t: performance.now(), axis: null,
        hasInner: maxInner > 6,
        startAtTop: !inAbout || box.scrollTop <= 3,
        startAtBot: !inAbout || box.scrollTop >= maxInner - 3,
      };
    };
    const onTouchMove = (e) => {
      if (!touchStart || e.touches.length !== 1) return;
      const t = e.touches[0], dx = t.clientX - touchStart.x, dy = t.clientY - touchStart.y;
      if (!touchStart.axis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
        touchStart.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? "x" : "y";
      }
      if (touchStart.axis !== "y") return;
      const dir = dy < 0 ? 1 : -1;
      // Inside scrollable About: let native scroll run unless the gesture started at the exact top/bottom edge pushing outward
      if (touchStart.hasInner) {
        if ((dir > 0 && !touchStart.startAtBot) || (dir < 0 && !touchStart.startAtTop)) return;
      }
      if (e.cancelable) e.preventDefault();
    };
    const onTouchEnd = (e) => {
      const s = touchStart; touchStart = null;
      if (!s || s.axis !== "y" || drag.current?.moved || performance.now() - draggedAt.current < 250) return;
      const t = e.changedTouches[0]; if (!t) return;
      const dy = t.clientY - s.y, dt = Math.max(1, performance.now() - s.t);
      const dir = dy < 0 ? 1 : -1;
      if (s.hasInner) {
        if ((dir > 0 && !s.startAtBot) || (dir < 0 && !s.startAtTop)) return;
      }
      if (Math.abs(dy) > 34 || Math.abs(dy) / dt > 0.32) goToRoomRef.current(roomTargetRef.current + dir);
    };

    addEventListener("wheel", onWheel, { passive: false });
    addEventListener("keydown", onKey);
    addEventListener("touchstart", onTouchStart, { passive: true });
    addEventListener("touchmove", onTouchMove, { passive: false });
    addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      removeEventListener("wheel", onWheel);
      removeEventListener("keydown", onKey);
      removeEventListener("touchstart", onTouchStart);
      removeEventListener("touchmove", onTouchMove);
      removeEventListener("touchend", onTouchEnd);
    };
  }, []);

  // Apple Fluid Interfaces scroll (phones only when DESKTOP_ROOMS is active):
  useEffect(() => {
    if (DESKTOP_ROOMS) return;
    const host = scrollHost();
    let timer = 0, touching = false, lastY = getY(), dir = 0, snapping = false;
    let lastWheel = 0, origin = null, held = false, heldDir = 0, heldFoot = false, lastAbs = 0, peak = 0, decCount = 0;
    let tg = null;
    const stopTouchGlide = () => {
      stopTouchAnim(); snapping = false;
      const r = TOUCH ? rootEl() : null;
      if (r && r.style.overflowY === "hidden") r.style.overflowY = "";
    };
    const geo = () => {
      const el = track.current; if (!el) return null;
      const vh = vpH(), range = el.offsetHeight - vh; if (range <= 0) return null;
      const curY = getY();
      const yOf = (uu) => el.offsetTop + (uu / (TRACK_VH - 100)) * range;
      const a = aboutRest() ?? yOf(TRACK_VH - 100);   // About's resting point: all of it in view
      const ft = document.getElementById("contact");
      const f = maxScrollY();
      const footTop = ft ? ft.getBoundingClientRect().top + curY : f;
      const inner = document.querySelector("#about .about-inner");
      const innerEnd = inner ? inner.offsetHeight + (inner.getBoundingClientRect().top + curY - (new DOMMatrixReadOnly(getComputedStyle(inner).transform === "none" ? undefined : getComputedStyle(inner).transform).m42)) : 0;
      const endA = Math.min(f, footTop - vh), e0 = Math.min(endA, Math.max(a, innerEnd + 32 - vh)), e = e0 - a < 24 ? a : e0;
      const stops = [0, Math.round(Math.min(f, yOf(LAND_VH))), Math.round(Math.min(f, a))];
      if (e > stops[2] + 2) stops.push(Math.round(Math.min(f, e)));
      if (f > stops[stops.length - 1] + 2) stops.push(Math.round(f));
      return { a: stops[2], e: e > stops[2] + 2 ? stops[3] : stops[2], f: Math.round(f), stops };
    };
    // the two stops around y, or null when y sits on a stop or in About's free reading stretch
    const segOf = (g, y) => {
      for (let i = 0; i < g.stops.length - 1; i++) {
        const A = g.stops[i], B = g.stops[i + 1];
        // phones: everything below Work (About and the footer) scrolls freely, like any iPhone page (RV: "like apple would do")
        if (y > A + 2 && y < B - 2) return (A === g.a && B === g.e) || (TOUCH && A >= g.a) ? null : [A, B];
      }
      return null;
    };
    // Apple critically damped spring (ζ = 1.0, zero overshoot) seeded with exact finger/coast velocity (px/s)
    // handoff = true: slightly snappier critically damped catch-up (stiffness 95, damping 19.5, ~0.65s) for live coast hand-off
    const runTouchSpring = (to, vPxPerSec = 0, isSnapBack = false, handoff = false) => {
      stopTouchAnim(); snapping = false;   // not stopTouchGlide: that turns scrolling back on, and the coast killRootCoast just ended would resume
      const unlock = () => { const r = rootEl(); if (r && r.style.overflowY === "hidden") r.style.overflowY = ""; };
      const from = getY(), dist = to - from;
      if (Math.abs(dist) < 1) { setY(to); lastY = to; unlock(); return; }
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      snapping = true; snapOff();
      if (reduced) {
        touchAnim.ctl = animate(from, to, {
          duration: 0.22, ease: EASE_OUT,
          onUpdate: (v) => setY(v),
          onComplete: () => { setY(to); touchAnim.ctl = null; snapping = false; lastY = to; unlock(); },
        });
        return;
      }
      const done = () => { setY(to); touchAnim.ctl = null; snapping = false; lastY = to; unlock(); };
      if (isSnapBack) {
        const stiffness = 130, damping = 22.8, omega = Math.sqrt(stiffness);
        const sameDir = Math.sign(vPxPerSec) === Math.sign(dist);
        const vel = sameDir ? Math.sign(vPxPerSec) * Math.min(Math.abs(vPxPerSec), omega * Math.abs(dist) * 0.98) : vPxPerSec * 0.35;
        touchAnim.ctl = animate(from, to, { type: "spring", stiffness, damping, mass: 1, velocity: vel, restDelta: 1.5, restSpeed: 15, onUpdate: (v) => setY(v), onComplete: done });
        return;
      }
      // section glide after the finger lifts (RV: "jumping between sections and rushing… going up and down"): it starts
      // at EXACTLY the finger's speed and only ever slows down to the stop. The spring it replaces ignored that speed:
      // a gentle push surged to ~2x the finger (10 → 21 px/frame), a fast one braked to half at the lift (42 → 17).
      // Cubic with start slope s0 (= finger speed × duration / distance) and end slope 0: for 1.5 ≤ s0 ≤ 3 it never
      // speeds up and never overshoots. Duration aims at s0 = 2, within 0.35–1.6s.
      const D = Math.abs(dist), v = Math.sign(vPxPerSec) === Math.sign(dist) ? Math.abs(vPxPerSec) : 0;
      const T = v > 1 ? Math.min(1.6, Math.max(0.35, (2 * D) / v)) : 1.6;
      const s0 = Math.min(3, (v * T) / D);
      const ease = (t) => s0 * t + (3 - 2 * s0) * t * t + (s0 - 2) * t * t * t;
      touchAnim.ctl = animate(from, to, { duration: T, ease, onUpdate: (y) => setY(y), onComplete: done });
    };
    // cancel any residual native compositor fling on #root cleanly in-place (preserving exact scrollTop)
    const killRootCoast = () => {
      const r = rootEl(); if (!r) return;
      // end Safari's own coast and keep it ended for the whole glide: scrolling stays off until the glide finishes or a
      // finger lands (stopTouchGlide turns it back on). Setting the position alone didn't stop the coast: it kept
      // pushing and the page stepped back -10 / -40px on arriving at the footer (RV: "footer jumps")
      const cur = r.scrollTop; r.style.overflowY = "hidden"; r.scrollTop = cur;
    };
    const settle = (to, v0, seg, fixed, ease) => {
      if (TOUCH) return runTouchSpring(to, (v0 || 0) * 1000, false);
      const y = getY(), dist = to - y; if (Math.abs(dist) < 2) return;
      const moving = v0 && Math.sign(v0) === Math.sign(dist) && Math.abs(v0) > 0.08;
      const dur = fixed || moving ? fixed || Math.min(1.4, Math.max(0.6, (3 * Math.abs(dist)) / Math.abs(v0) / 1000))
        : Math.max(0.7, GLIDE_S * Math.sqrt(Math.min(1, Math.abs(dist) / (seg[1] - seg[0]))));
      const s0 = moving ? (v0 * dur * 1000) / dist : 0;
      snapping = true; snapOff();
      const done = () => { snapping = false; lastY = getY(); };
      if (lenis) lenis.scrollTo(to, { duration: dur, easing: moving ? openEaseFrom(s0) : ease || openEase, force: true, onComplete: done });
      else { scrollTo({ top: to, behavior: "smooth" }); setTimeout(done, dur * 1000); }
    };
    wheelGate.fn = (d) => {
      if (!d.event.type.includes("wheel")) return true;
      const t = performance.now(), dy = d.deltaY, ad = Math.abs(dy);
      const swallow = () => { if (d.event.cancelable) d.event.preventDefault(); return false; };
      if (t - lastWheel > 180) { origin = lenis.targetScroll; held = false; heldDir = 0; heldFoot = false; peak = 0; decCount = 0; }
      lastWheel = t;
      if (held) {
        // ignore macOS 120Hz inertia quantization bumps (e.g. 2, 1 -> 3) and Footer-up same-gesture ramp-up;
        // only an opposite-direction input or a real fresh push breaks the hold
        const opp = heldDir && dy && Math.sign(dy) !== heldDir && ad >= 3;
        const fresh = !heldFoot && ad > Math.max(8, lastAbs * 1.35 + 4);
        if (opp || fresh) { held = false; heldDir = 0; heldFoot = false; peak = ad; decCount = 0; cancel(); origin = lenis.targetScroll; }
        else { lastAbs = ad; return swallow(); }
      }
      const g = geo(); if (!g || introRef.current || !dy) return true;
      const from = lenis.targetScroll, to = from + dy;
      if (dy < 0 && from >= g.f - 2 && !snapping) {
        const back = g.stops[g.stops.length - 2], wait = footerCtl.lift?.() || 0;
        held = true; heldDir = -1; heldFoot = true; lastAbs = ad; snapping = true;
        setTimeout(() => { snapping = false; settle(back, 0, [back, g.f], FOOT_BACK_S, footBackEase); }, wait);
        return swallow();
      }
      for (const st of g.stops) {
        if (Math.abs(origin - st) <= 2) continue;
        if ((from < st - 0.5 && to >= st) || (from > st + 0.5 && to <= st)) { held = true; heldDir = Math.sign(dy); heldFoot = false; lastAbs = ad; lenis.scrollTo(st); return swallow(); }
      }
      peak = Math.max(peak, ad);
      // require 3 consecutive decayed ticks so 120Hz trackpad beat frames (e.g. 14, 3, 14) never misfire mid-gesture
      if (ad < peak * 0.55) decCount++; else decCount = 0;
      if (!snapping && !clickGlide.on && peak > 6 && decCount >= 3 && segOf(g, getY())) {
        dir = Math.sign(dy); check();
        if (snapping) { held = true; heldDir = Math.sign(dy); heldFoot = false; lastAbs = ad; decCount = 0; return swallow(); }
      }
      return true;
    };
    const check = () => {
      if (touching || snapping || clickGlide.on || introRef.current || document.documentElement.classList.contains("menu-open")) return;
      const g = geo(); if (!g) return;
      const y = getY(), seg = segOf(g, y); if (!seg) return;
      if (TOUCH) {
        const t0 = trail[0], now = performance.now();
        const vPxPerSec = t0 && now - t0[0] > 8 && now - trail[trail.length - 1][0] <= 100
          ? ((y - t0[1]) / (now - t0[0])) * 1000 : 0;
        const projected = y + appleProject(vPxPerSec, 0.9985);
        const mid = (seg[0] + seg[1]) / 2;
        const to = Math.abs(vPxPerSec) > 40 ? (projected >= mid ? seg[1] : seg[0])
          : (dir > 0 ? ((y - seg[0]) / Math.max(1, seg[1] - seg[0]) > 0.14 ? seg[1] : seg[0])
            : dir < 0 ? ((y - seg[0]) / Math.max(1, seg[1] - seg[0]) < 0.86 ? seg[0] : seg[1])
            : (y >= mid ? seg[1] : seg[0]));
        if (y >= g.f - 6 && to < g.f - 6) footerCtl.lift?.();
        killRootCoast();
        const isSnapBack = (dir > 0 && to === seg[0]) || (dir < 0 && to === seg[1]);
        runTouchSpring(to, vPxPerSec, isSnapBack, true);
        return;
      }
      if (!dir) return;
      const rest = lenis ? lenis.targetScroll : y;
      const p = (rest - seg[0]) / (seg[1] - seg[0]);
      const t0 = trail[0], now = performance.now();
      const v = t0 && now - t0[0] > 8 ? (y - t0[1]) / (now - t0[0]) : 0;
      settle(dir > 0 ? (p > 0.12 ? seg[1] : seg[0]) : (p < 0.88 ? seg[0] : seg[1]), v, seg);
    };
    const trail = [];
    let coastCheck = false;   // true only after a native About swipe lifts
    const onScroll = () => {
      const y = getY(), now = performance.now();
      trail.push([now, y]); while (trail.length && now - trail[0][0] > 100) trail.shift();
      if (!snapping && Math.abs(y - lastY) > 0.5) dir = Math.sign(y - lastY); lastY = y;
      // Option A live velocity hand-off: when a native About coast crosses past About's top/end into a transition zone,
      // immediately hand its live speed to the critically damped spring — zero slowdown/pause/restart
      if (TOUCH && coastCheck && !touching && !snapping && !clickGlide.on && !tg) {
        const g = geo();
        const seg = g && segOf(g, y);
        if (seg && ((dir < 0 && y < g.a - 6) || (dir > 0 && y > g.e + 6))) {
          const t0 = trail[0];
          const vPxPerSec = t0 && now - t0[0] > 8 ? ((y - t0[1]) / (now - t0[0])) * 1000 : 0;
          if (Math.abs(vPxPerSec) > 30) {
            coastCheck = false; clearTimeout(timer);
            const projected = y + appleProject(vPxPerSec, 0.9985);
            const to = projected >= (seg[0] + seg[1]) / 2 ? seg[1] : seg[0];
            if (y >= g.f - 6 && to < g.f - 6) footerCtl.lift?.();
            killRootCoast();
            // downward coast into Footer uses the same calm editorial spring (handoff = false) so About -> Footer never rushes;
            // upward coast out of About into Work keeps the livelier handoff catch-up
            runTouchSpring(to, vPxPerSec, (dir > 0 && to === seg[0]) || (dir < 0 && to === seg[1]), dir < 0);
            return;
          }
        }
      }
      if (!touching && !snapping) { clearTimeout(timer); timer = setTimeout(check, TOUCH ? 75 : 180); }
      if (!TOUCH && !snapping && !touching && lenis && now - lastWheel > 40 && now - lastWheel < 1500 && Math.abs(lenis.targetScroll - lenis.animatedScroll) < innerHeight * 0.03) check();
    };
    const onScrollEnd = () => { if (TOUCH && !touching && !snapping && !tg) { coastCheck = false; clearTimeout(timer); check(); } };
    const cancel = () => {
      stopTouchGlide();
      if (snapping || clickGlide.on) { snapping = false; clickGlide.on = false; lenis?.scrollTo(getY(), { immediate: true, force: true }); }
    };
    // 2-phase Apple touch controller: 1:1 tracking + progressive rubber-banding -> momentum projection + critically damped spring
    const tStart = (e) => {
      if (!TOUCH) return;
      if (e.touches.length > 1) { tg = null; return; }   // multi-touch protection
      touching = true; coastCheck = false; clearTimeout(timer);
      stopTouchGlide();
      clickGlide.on = false;
      if (introRef.current || document.documentElement.classList.contains("menu-open") || document.documentElement.classList.contains("lb-open")) { tg = null; return; }
      const t = e.touches[0], curY = getY();
      tg = { id: t.identifier, x0: t.clientX, y0: t.clientY, lockY: t.clientY, startY: curY, axis: null, own: false, minY: 0, maxY: 0, seg: null, samples: [[performance.now(), curY]] };
    };
    const tMove = (e) => {
      if (!TOUCH || !tg) return;
      let t = null;
      for (let i = 0; i < e.touches.length; i++) if (e.touches[i].identifier === tg.id) { t = e.touches[i]; break; }
      if (!t) return;
      const dx = t.clientX - tg.x0, dy = t.clientY - tg.y0;
      if (!tg.axis) {
        if (Math.hypot(dx, dy) < 8) return;
        // sideways (Work carousel) vs up/down, decided at once (no wait): anything that leans sideways is sideways. Leaning
        // to up/down (old 1.15 bias) let a thumb's slightly diagonal sideways swipe slip into a page glide to the landing (RV).
        if (Math.abs(dx) >= Math.abs(dy)) { tg.axis = "x"; return; }
        tg.axis = "y"; tg.lockY = t.clientY; tg.startY = getY();
        const g = geo(); if (!g) return;
        const y = tg.startY, wantDown = dy < 0, hasAboutRead = g.f > g.a + 2;
        // below Work it's all Safari's own scrolling, About and footer alike; only leaving About upwards into Work is ours
        const inAboutRead = hasAboutRead && (y > g.a + 2 || (Math.abs(y - g.a) <= 12 && wantDown));
        if (inAboutRead) { tg.own = false; tg.g = g; return; }
        // Treat positions within ±24px of a stop as settled at that stop so fractional scrollTop / restDelta never
        // traps a swipe against the previous segment's rubber-band wall (e.g. settled 2px above Work refusing to scroll down).
        let ni = -1, best = 24;
        g.stops.forEach((st, i) => { const d = Math.abs(y - st); if (d <= best) { best = d; ni = i; } });
        const seg = ni >= 0 ? null : segOf(g, y);
        if (seg) {
          tg.minY = seg[0]; tg.maxY = seg[1]; tg.seg = seg;
        } else {
          if (ni < 0) {
            best = 1e9;
            g.stops.forEach((st, i) => { const d = Math.abs(y - st); if (d < best) { best = d; ni = i; } });
          }
          tg.minY = ni > 0 ? g.stops[ni - 1] : g.stops[0];
          tg.maxY = ni < g.stops.length - 1 ? g.stops[ni + 1] : g.stops[g.stops.length - 1];
          if (hasAboutRead && Math.abs(y - g.a) <= 24 && !wantDown) tg.maxY = g.a;
          if (hasAboutRead && y >= g.e - 32 && y <= g.e + 24 && wantDown) tg.minY = Math.min(y, g.e);
        }
        tg.own = true;
        tg.f = g.f; tg.dim = vpH();
      }
      // About is read with Safari's own scrolling. But after the page has been moved by code, iPhone Safari sometimes
      // refuses a swipe there and doesn't scroll at all (RV: "it refuses and then scrolls"; sim: up from About after the
      // footer never moved). Safari signals the moment it takes a swipe for scrolling (pointercancel); if the finger has
      // travelled 24px without that, it refused: follow the finger ourselves, within About, like the transitions do.
      // (The page position can't be the test: Safari reports it a few frames late, and the two would fight.)
      if (tg.axis === "y" && !tg.own && tg.g && !tg.about && !tg.native) {
        if (Math.abs(t.clientY - tg.lockY) > 24) {
          const g = tg.g;
          tg.own = true; tg.about = true; tg.minY = g.a; tg.maxY = g.f; tg.startY = getY(); tg.lockY = t.clientY;
          tg.f = g.f; tg.dim = vpH(); tg.samples = [[performance.now(), tg.startY]];
        }
      }
      if (tg.axis !== "y" || !tg.own) return;
      if (e.cancelable) e.preventDefault();
      // zero DOM layout reads during 120Hz touchmove: cached bounds + progressive Apple rubber-band
      const raw = tg.startY - (t.clientY - tg.lockY);
      let nextY = raw;
      if (raw < tg.minY) nextY = tg.minY - appleRubber(tg.minY - raw, tg.dim, 0.55);
      else if (raw > tg.maxY) nextY = tg.maxY + appleRubber(raw - tg.maxY, tg.dim, 0.55);
      nextY = Math.max(0, Math.min(tg.f, nextY));
      setY(nextY);
      const now = performance.now();
      tg.samples.push([now, nextY]);
      while (tg.samples.length > 2 && now - tg.samples[0][0] > 90) tg.samples.shift();
    };
    const nativeTook = () => { if (tg) tg.native = true; };
    const tEnd = (e) => {
      if (!TOUCH) return;
      if (e.touches && e.touches.length > 0) return;
      touching = false; clearTimeout(timer);
      const cur = tg; tg = null;
      if (!cur || cur.axis === "x") return;
      if (!cur.own) { coastCheck = true; timer = setTimeout(check, 75); return; }
      const g = geo(); if (!g) return;
      const y = getY(), now = performance.now();
      const lastS = cur.samples[cur.samples.length - 1], firstS = cur.samples[0];
      // release velocity in px/s (0 if finger deliberately paused >120ms before lifting)
      const vPxPerSec = lastS && now - lastS[0] <= 120 && lastS[0] - firstS[0] > 6
        ? ((lastS[1] - firstS[1]) / (lastS[0] - firstS[0])) * 1000 : 0;
      if (cur.about) {   // a rescued About swipe: carry on like Safari would, and stop within About
        const to = Math.max(cur.minY, Math.min(cur.maxY, y + appleProject(vPxPerSec, 0.9985)));
        if (Math.abs(to - y) > 1) runTouchSpring(to, vPxPerSec, false); else runTouchSpring(Math.max(cur.minY, Math.min(cur.maxY, y)), 0, true);
        return;
      }
      const clamped = Math.max(cur.minY, Math.min(cur.maxY, y));
      let seg = cur.seg || segOf(g, clamped);
      if (!seg && Math.abs(vPxPerSec) > 40) {
        const probe = Math.max(cur.minY, Math.min(cur.maxY, clamped + Math.sign(vPxPerSec) * 6));
        seg = segOf(g, probe);
      }
      if (!seg) {
        let near = cur.minY;
        for (const st of g.stops) if (Math.abs(y - st) < Math.abs(y - near)) near = st;
        if (Math.abs(y - near) > 1) runTouchSpring(near, 0, true);
        return;
      }
      // Apple WWDC 2018 momentum projection: project resting endpoint, snap to nearest stop in [A, B]
      const [A, B] = seg, moved = y - cur.startY;
      const projected = y + appleProject(vPxPerSec, 0.9985);
      const mid = (A + B) / 2;
      // Commit on projected endpoint past midpoint, or a deliberate >12% thumb drag in one direction without reversing (matches desktop 12%)
      const deliberate = Math.abs(moved) > (B - A) * 0.12 && (vPxPerSec === 0 || Math.sign(vPxPerSec) === Math.sign(moved));
      const to = deliberate ? (moved > 0 ? B : A) : (projected >= mid ? B : A);
      const isSnapBack = (to === A && moved > 0 && vPxPerSec >= 0) || (to === B && moved < 0 && vPxPerSec <= 0);
      if (cur.startY >= g.f - 6 && to < g.f - 6) footerCtl.lift?.();
      runTouchSpring(to, vPxPerSec, isSnapBack);
    };
    let wTimer = 0;
    const wheel = () => { clickGlide.on = false; if (!held) cancel(); clearTimeout(wTimer); wTimer = setTimeout(check, 90); };
    host.addEventListener("scroll", onScroll, { passive: true });
    host.addEventListener("scrollend", onScrollEnd, { passive: true });
    addEventListener("touchstart", tStart, { passive: true });
    document.addEventListener("pointercancel", nativeTook, true);
    addEventListener("touchmove", tMove, { passive: !TOUCH });
    addEventListener("touchend", tEnd, { passive: true });
    addEventListener("touchcancel", tEnd, { passive: true });
    addEventListener("wheel", wheel, { passive: true });
    return () => {
      wheelGate.fn = null; clearTimeout(timer); clearTimeout(wTimer); stopTouchGlide();
      host.removeEventListener("scroll", onScroll); host.removeEventListener("scrollend", onScrollEnd);
      removeEventListener("touchstart", tStart); removeEventListener("touchmove", tMove); document.removeEventListener("pointercancel", nativeTook, true);
      removeEventListener("touchend", tEnd); removeEventListener("touchcancel", tEnd);
      removeEventListener("wheel", wheel);
    };
  }, []);
  const toY = (frac) => (e) => { e.preventDefault(); if (DESKTOP_ROOMS) goToRoom(frac ? 1 : 0); else scrollToVh(frac ? LAND_VH : 0); };
  const toContact = (e) => { e.preventDefault(); if (DESKTOP_ROOMS) goToRoom(3); else smoothTo(maxScrollY()); };
  const toAbout = (e) => { e.preventDefault(); if (DESKTOP_ROOMS) goToRoom(2); else { const y = aboutRest(); if (y != null) smoothTo(y); } };
  const stop = (e) => e.preventDefault();
  // arriving back from a project page: jump straight to the section that was asked for
  useLayoutEffect(() => {   // before paint, so the page never shows its top first
    const t = pendingTarget; pendingTarget = null;
    if (DESKTOP_ROOMS) {
      if (returnIndex != null) returnIndex = null;
      return;
    }
    if (!t) return;
    const at = () => { const el = track.current; return t === "work" ? trackY(el, LAND_VH)
      : t === "about" ? aboutRest() : maxScrollY(); };
    const land = () => { const y = at(); lenis?.resize(); stopTouchAnim(); setY(y); lenis?.scrollTo(y, { immediate: true, force: true }); return y; };   // resize: it still has the (shorter) project page's height
    land();
    // hold it there for a moment: a late layout change, the browser's scroll restoration or leftover smooth-scroll
    // momentum from the project page could otherwise drift it back up towards the landing
    let n = 0; const keep = () => { if (Math.abs(getY() - at()) > 2) land(); if (++n < 20) requestAnimationFrame(keep); };
    requestAnimationFrame(keep);
    {
      if (returnIndex != null) {   // the card the project page folds back into
        returnIndex = null;
      }
    }
  }, []);
  const w = WORK[idx];
  // Work's backdrop crossfades like the footer: each new picture fades in (1.6s) ON TOP of the old one, which stays
  // fully opaque underneath until it's gone, so the colour drifts with no dip. A rising z-index keeps the newest on top
  const bgZ = useRef({ idx, z: 1 });
  const bgLayer = (i) => { if (bgZ.current.idx !== i) bgZ.current = { idx: i, z: bgZ.current.z + 1 }; return bgZ.current.z; };

  const stageContent = (
    <div className="stage" onClick={backHome} data-home={inWork}>
      <motion.div className="work-bg" style={{ opacity: bgOp }} aria-hidden="true">
        <AnimatePresence initial={false}>
          <motion.div key={idx} className="work-bg-pic" style={{ zIndex: bgLayer(idx) }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0.999, transition: { duration: 1.65, ease: "linear" } }} transition={{ duration: 1.6, ease: [0.42, 0, 0.58, 1] }}><WorkBgImg src={w.src} /></motion.div>
        </AnimatePresence>
      </motion.div>

      {atTop && !intro && <Trail images={TRAIL_IMAGES} />}

      <HeroFrame scale={heroScale} opacity={heroOp} y={DESKTOP_ROOMS ? workShiftY : undefined} win={heroWin} open={open} frozen={!atTop || intro} mobile={dims.mobile} current={WORK.indexOf(w)} full={dims.full ? { W: dims.cw, H: dims.ch, bw: dims.box, bh: dims.box * 4 / 3 } : null} onShow={(n) => { if (topRef.current) { posTarget.set(n); pos.jump(n); } }} />
      <motion.div className="strip" style={{ opacity: stripOp, filter: stripBlur, y: stripUp }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onClickCapture={onClickCapture}>
        {WORK.map((wk, i) => <WorkCard key={i} i={i} w={wk} base={cardScale} spread={spread} pos={pos} radius={cardRadius} dims={dims} onPick={pick} clipW={exitW} clipR={exitR} inner={exitInner} fade={exitFade} centreOff={centreOff} fg={fg} />)}
      </motion.div>

      <MorphName hand={morphOn || fromMorph} topY={topY} botY={botY} scale={nameScale} opacity={nameOp} filter={nameBlur} mask={nameMask} />
      {/* scroll cue: a small arrow bouncing at the foot of the landing; fades with the tagline, a click glides into Work */}
      {!DESKTOP_ROOMS && (
        <motion.button className="scroll-cue" aria-label="Scroll to Work" style={{ opacity: tagOp, pointerEvents: cuePE }}
          onClick={(e) => { e.stopPropagation(); scrollToVh(LAND_VH); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6" /></svg>
        </motion.button>
      )}
      <motion.p className="tagline" style={{ opacity: tagOp }}>Multidisciplinary Creative — Shaping stories and experiences<br />with purpose, precision, and a whole lot of heart.</motion.p>

      {dims.full && <motion.div className="work-scrim" style={{ opacity: uiOp }} aria-hidden="true" />}
      {/* the same for the white header, only as strong as the cover needs: NYC's floor is nearly white */}
      {dims.full && <motion.div className="work-scrim-top" style={{ opacity: uiOp }} aria-hidden="true"><i style={{ opacity: w.slug === "nyc-and-back" ? 1 : 0.5 }} /></motion.div>}
      <motion.div className="work-ui" style={{ opacity: uiOp, y: uiY, filter: uiBlur, pointerEvents: inWork ? "auto" : "none" }}>
        <div className="caption" aria-live="polite">
          <div className="caption-row">
            <button className="arrow" aria-label="Previous project" onClick={() => go(-1)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
            </button>
            <button className="titles" aria-label={`Open ${w.title}`} onClick={() => pick(WORK.indexOf(w))}>{WORK.map((wk, j) => <WorkTitle key={j} i={j} title={wk.title} category={wk.category} pos={pos} />)}</button>
            <button className="arrow" aria-label="Next project" onClick={() => go(1)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
          <span className="sr-only">{w.title}{w.category ? `, ${w.category}` : ""}</span>
        </div>
      </motion.div>
    </div>
  );

  const aboutSection = (
    <section id="about" className="about" aria-labelledby="about-h" style={DESKTOP_ROOMS ? undefined : { marginTop: `-${ABOUT_PULL_VH}vh`, "--about-pull": ABOUT_PULL_VH }}>
      <motion.div ref={aboutInner} className="about-inner" style={{ opacity: aboutOp, y: aboutY, filter: aboutBlur }}>
        <h2 id="about-h" className="eyebrow">About</h2>
        <div ref={split} className="about-split">
          <div className="about-story">
            <div ref={storyBody} className="story-body" data-cut={!!storyFit} data-open={storyOpen}
              style={storyFit ? { maxHeight: storyOpen ? storyFit.full : storyFit.fit } : undefined}>
            <p>I was deep into dentistry when the shift began, though in hindsight, the seeds were planted long before. I’d been carrying a camera since the 10th grade, treating photography as my way of seeing the world. Not a job, not a plan. Just something I did, casually, constantly.</p>
            <div id="story-more" className="story-more" data-open={storyOpen}>
              <div className="story-more-inner">
                <p>Then came New York.</p>
                <p>It was a fall trip after my final year in dental school, meant to be a break before stepping into clinics and consultations for real. But instead, it cracked something open. The pace, the art, the friction of cultures and ideas, it hit differently. Suddenly, I wasn’t sure I belonged in the quiet certainty of a medical life anymore.</p>
                <p>I didn’t flip a switch. I followed a spark.</p>
                <p>I started tracing the line between instinct and intent, connecting the way I composed a frame with how brands tell stories. What began as a subtle shift in perspective slowly rewired everything. From clinical logic to creative reasoning. From procedures to possibilities. Eventually, I found my way into communication design and advertising. And the further I pushed into this world, the more I found my people. Jumpstart WA and Award School helped me make sense of the beautiful chaos, but more than that, they introduced me to some of the sharpest, most generous minds I’ve met.</p>
                <p>Looking back, dentistry, photography and creative communications don’t feel like separate chapters anymore. Each has taught me a different way of seeing, thinking and understanding people.</p>
                <p>And while the nature of my work has changed, the care I bring to it hasn’t. Over time, I’ve come to believe that the difference between good work and great work often comes down to something remarkably simple: caring enough.</p>
              </div>
            </div>
            </div>
            <button ref={storyBtn} className="story-toggle" data-cut={!!storyFit} aria-expanded={storyOpen} aria-controls="story-more" onClick={() => setStoryOpen((v) => !v)}>
              {storyOpen ? "Read less" : "Read more"}
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
            </button>
          </div>
          <motion.figure ref={(el) => { portraitEl.current = el; portraitEl0.current = el; }} className="about-portrait">
            <motion.span className="about-portrait-win" style={{ scale: portraitS, borderRadius: portraitR }}>
              <motion.img src={portrait} decoding="async" alt="Vignesh Ravichandran, seated, looking off to the side" style={{ scale: portraitZoom }} />
            </motion.span>
          </motion.figure>
        </div>
        <div className="about-ledger">
          <div className="about-ledger-row">
            <h3>Agencies &amp; Clients</h3>
            <LogoMarquee />
          </div>
          <div className="about-ledger-row">
            <h3>Background</h3>
            <ul className="about-bg-list">
              <li><strong>AWARD School</strong> — 3× Best in Brief (OOH, Social Media, Commercial Creativity)</li>
              <li><strong>JumpStart WA</strong> — Final Pitch Winner</li>
              <li><strong>Master of Strategic Communications</strong>, UWA</li>
            </ul>
          </div>
        </div>
      </motion.div>
    </section>
  );

  if (DESKTOP_ROOMS) {
    return (
      <main className="page dr-shell" data-lenis-prevent>
        <CardCursor />
        <div className="nav-shade" data-on={shade} aria-hidden="true" />
        <SiteNav section={section} onTop={toY(0)} onWork={toY(1)} onAbout={toAbout} onContact={toContact} beat={DESKTOP_ROOMS && cueRoom === 0 && !intro} />

        <motion.div ref={track} className="dr-stage" data-full={dims.full || undefined} style={{ visibility: stageVis, pointerEvents: stagePE }}>
          {stageContent}
        </motion.div>

        <motion.div className="dr-about-clip" style={{ visibility: aboutVis, maskImage: aboutNavMask, WebkitMaskImage: aboutNavMask }}>
          <motion.div ref={aboutBoxRef} className="dr-about" data-lenis-prevent style={{ y: aboutLayerY, pointerEvents: aboutPE }}
            onScroll={(e) => { if (roomTargetRef.current === 2) { setShade(e.currentTarget.scrollTop > 16); syncAboutCue(); } }}>
            {aboutSection}
          </motion.div>
        </motion.div>

        <motion.div className="dr-foot" style={{ y: footLayerY, visibility: footVis, pointerEvents: footPE }}>
          <Footer toTop={() => goToRoom(0)} roomActive={footActive} />
        </motion.div>

        <motion.button
          className="dr-cue"
          data-work={cueRoom === 1}
          aria-label={cueRoom === 0 ? "Scroll to Work" : cueRoom === 1 ? "Scroll to About" : "Scroll to Contact"}
          style={{ opacity: roomCueOp, pointerEvents: roomCuePE }}
          onClick={(e) => { e.stopPropagation(); goToRoom(Math.min(3, roomTargetRef.current + 1)); }}
        >
          <span className="dr-cue-stage" aria-hidden="true">
            <span className="dr-cue-word">Scroll</span>
            {/* phones: the letters slide in evenly from both sides behind a ball at the centre; it lifts, drops back with weight, and the landing sends them out again */}
            <span className="dr-cue-roll">
              <span className="dr-cue-letters">
                {[["s", -1.068], ["c", -0.508], ["r", -0.036], ["o", 0.458], ["l", 0.892], ["l", 1.149]].map(([ch, x], i) => (
                  <span key={i} className="dr-cue-l" style={{ "--x": `${x}em` }}>{ch}</span>))}
              </span>
              <span className="dr-cue-lift"><i /></span>
            </span>
            <span className="dr-cue-icon">
              <svg className="dr-cue-mouse" viewBox="0 0 14 20" fill="none">
                <rect x="1.2" y="1.2" width="11.6" height="17.6" rx="5.8" stroke="currentColor" strokeWidth="1.45" />
                <rect className="dr-cue-dot" x="6.1" y="4.6" width="1.8" height="4.2" rx="0.9" fill="currentColor" />
              </svg>
            </span>
          </span>
        </motion.button>
      </main>
    );
  }

  return (
    <main className="page">
      <CardCursor />
      <div className="nav-shade" data-on={shade} aria-hidden="true" />
      <SiteNav section={section} onTop={toY(0)} onWork={toY(1)} onAbout={toAbout} onContact={toContact} beat={DESKTOP_ROOMS && cueRoom === 0 && !intro} />

      <section ref={track} className="track" style={{ height: `${TRACK_VH}vh`, "--track-vh": TRACK_VH }}>
        {stageContent}
      </section>

      {aboutSection}

      <Footer toTop={() => smoothTo(0)} />
    </main>
  );
}

createRoot(document.getElementById("root")).render(<Root />);
