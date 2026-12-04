# RV landing page — Vignesh Ravichandran

Personal portfolio landing page: React 18 + Framer Motion 11, bundled with esbuild into a single `dist/index.html` (fonts + JS inlined) plus `dist/img/*.jpg`.

## Commands
- `npm install`
- `npm run build` → `dist/index.html` + `dist/img/`
- `npm run serve` → preview locally
- `npm run glyphs` → regenerate `src/glyphs3.json` (letter outlines for the morph) after changing fonts or the per-letter plan in `glyphs3.js`

## Files
- `sanity-fetch.js` → `src/sanity.json` — Work projects from Sanity (studio in `../studio-ravichandhran.in`, project `twr5e2xx`, dataset `production`), fetched before every build (`npm run build`, or `npm run content` alone). Only PUBLISHED documents count; order comes from the "Work row" document (else oldest first). Images use Sanity's CDN (`?w=2400` full, `?w=900` tiles; real sizes from asset metadata). Nothing published / offline → falls back to `PROJECTS` placeholders in app.jsx. Private dataset: `SANITY_READ_TOKEN=… npm run build`. Mapping: title, layout, slug, client, headline, disciplines → Role, services (ticked from the five footer Services) → tags under the description (`.proj-services`, pentagram.com-style), year, summary → description, cover, photos. Case-study "Page" body blocks render via `ProjectBody` — the page shows ONLY these (the cover is the Work card and is not repeated; it stands in as the hero only when a project has no Page blocks). The first block's first image carries `project-hero` so a Work card flies into it (image Full/Wide/Inset, two images, grid, video file or YouTube/Vimeo, audio, text, quote, credits, PDF link; Lottie not drawn yet), styles `.proj-body` / `.pb-*` in template.html.
- `src/app.jsx` — the whole page (components below)
- `template.html` — CSS, theme variables, `/*FONTS*/` and `/*BUNDLE*/` placeholders
- `build.js` — inlines bundle + fonts into the template
- `glyphs3.js` → `src/glyphs3.json` — sans outlines + each letter's target outline for the morph
- `img/00–10.jpg` — RV's photos (up to 2400px; placeholder covers for the Work projects, picked per project by `img` in `PROJECTS`)

## Behaviour (all decided with RV — keep unless asked)
**Landing (start state)**
- Black (dark) or #f5f5f7 Apple white (light); the toggle icon shows the mode on screen (moon = dark, sun = light); hovering it previews the other mode on the whole page (any hover on the button, after 120ms; leave = back, click = keep). Every switch animates the theme colours themselves (`@property` colour variables on :root, 0.7s), so the live page changes together — no snapshot crossfade (that froze/jumped moving things) and no per-element colour transitions; light-mode text is UI black #1d1d1f. Light/Dark pill toggle top-right (replaces ®2026), saved in localStorage.
- "Vignesh" above, "Ravichandran" below, Inter Tight 700, with one landscape window (`HeroFrame`) between them. Small corner radius (10px), NOT a pill.
- The window shows the full card photo zoomed to 115% (`HERO_ZOOM`), cycling the Work covers (in Work order) every 2.2s with a crossfade; WORK lands on the project the window was showing.

- Scroll cue: a thin down-chevron (`.scroll-cue`, 22px, --fg-70) at the foot of the landing (2.6vh up), bouncing gently (8px, 2s ease-in-out; still under reduced motion); fades with the tagline; a click glides into Work.

**Cursor move OR press-and-hold → morph state**
- Window shrinks/fades, the two lines close up and grow, and every letter morphs (true outline morph via flubber, `MorphName`) into RV's cut-paper letters, traced from his reference (`paper/trace.js` → `paper/letters.json`; source image `paper/name-letters.jpg`; `img/paper.jpg` is the same image whitened (desaturated to 12% colour, lifted slightly) for the dark-mode texture). Size kept as the previous mixed-type end state. Both modes: clean solid shapes only, like the footer VIGNESH (the photo paper texture overlay was removed — it read blurry).
- Footer VIGNESH drops in and rests as the cut-paper shapes (shape only, so the footer wash passes through); no morphing while it drops. Once landed, hover (mouse) or press-and-hold (touch) morphs it to Libre Baskerville 700; release morphs back to paper. Once it lands it hints by itself: morphs to the serif and back once (re-arms after scrolling well back up). A click/tap keeps the serif until clicked again (reset when the footer scrolls back up).
- Cursor move also shows the image trail (`Trail`). Motion is the FIRST design (the user prefers its smoothness): each image springs in (stiffness 260, damping 24, mass 0.6) from 40% scale, drifting forward from a quarter of the last move behind the cursor, holds, and after 0.9s fades out (0.4s, to 92%). Size/spacing from later rounds: a 245×170 box per image (photo fitted inside, not cropped; scaled down below 1343px wide, min 0.55), one every ~120px of travel, centred on the cursor, passing OVER the name. No invert effect. Stops (no new images, last ones fade) when the cursor heads into the nav band (top 120px) or over the nav.
- Press-and-hold morphs; moving while still pressed draws the trail too.
- Scrolling away while morphed: no snap-back; the name stays cut-paper as it fades, and the window opens from a closed slit between the lines (scroll-linked). Resets at the top.
- Stops after ~420ms idle; morph back ≈0.38s (quicker than in, 0.6s).

**Scroll (all scroll-linked, no springs/lag)**
- Whole page uses Lenis smooth scrolling (wheel only; touch stays native; sideways swipes are left to the Work row; nav jumps go through `smoothTo`).
- Name never moves on scroll — it only fades + light blur (gone by ~25% of the landing scroll).
- The window is a clip-path mask over a full-size card: mask opens from the small window to full (0–65% of `open`), photo settles 115% → 100% (45–100%). Then it hands over to the same photo in the Work row (`stripOp` switches at p ≥ 0.87).
- Landing → Work is 300vh (`LAND_VH`): the first 69% (`FRAME_PART`, 207vh) opens the photo, the rest is the side cards sliding out, so a click into Work keeps one gentle pace — the cards open over ~1.1s and settle as the glide stops (they used to shoot out in ~0.25s). `landP` maps scroll → p (0–0.88 photo, 0.88–1 cards). The track's height comes from `TRACK_VH` in app.jsx (not CSS).
- Work: side projects slide STRAIGHT out to both sides (no tilt, never translucent; side cards dim via brightness). Row loops.
- Projects change only sideways: trackpad swipe / shift-scroll (one swipe = one project), drag, arrow buttons, arrow keys, clicking a side card. Vertical scroll continues to About.
- Work background = blurred current project — pre-blurred, never a live CSS blur (that re-blurred the whole screen as it faded in: the lag on first entering Work). Sanity photos use the CDN's own blur (`?w=64&blur=14`, since Sanity's CORS list blocks reading pixels); same-origin photos (share link) are shrunk to 20px on a canvas and smoothed back up. Built in idle time after load (`softOf`), along with decoding every Work cover. `.work-bg` is its own layer (`will-change: opacity`).
- Work → About is one long smootherstep crossfade: the window keeps shrinking, fades out by 70% of the exit and blurs from outside (the whole row is blurred, up to 30px, so its edges soften too — a blur on the card itself kept the mask edges sharp), the blurred backdrop melts out (20–84%), and About rises on the same curve. Checked: the visible window is ≤2% opaque by the time the story reaches it.
- Nav keeps its inverting (difference) look; a faint solid echo of each letter and the light/dark icon (`--nav-echo`, 55%) sits on top so it stays legible over mid-tone Work photos. No shade behind the nav in Work (RV said no).
- Work card cursor (`CardCursor`, mouse only): over the centre card the cursor becomes VIEW, over a side card PREV / NEXT, in RV's cut-paper menu letters at the menu's size (same morph), with the lit menu's dark cut edge (#0b0b0b, both modes); the word never scales (only fades) and is snapped to whole pixels, or it renders soft; dark mode: every word wears the WORK menu item's four colours letter for letter (pink, yellow, blue, slate) so it matches the lit menu; light mode: each scrap's own true colour. It appears by morphing Inter Tight into paper, changes word scrap by scrap, letters 15% larger than the menu, on an 84px white frosted circle (backdrop blur 18px, 58% white, both modes; its svg box is padded like the menu ink so no letter is ever clipped) so it reads over any photo, fades on leave, presses to 90%. E / I / P / X were traced for it (`node paper/menu-trace.js <alphabet.bmp> 16 paper/menu-letters.json EPX`, I at 9px); the menu's size is fixed to its own letter set. The arrow buttons under the caption are hidden on mouse devices (touch keeps them).
- In Work, a tap/click on empty space (not a card, arrow or link) glides back to the landing (1.8s ease); the reveal plays in reverse. Cursor hints with n-resize.
- On the calm landing, clicking the photo between the name lines scrolls into Work (same smooth scroll as the WORK link). Over the photo the cursor is a pointer and the trail/press-morph stay off (a quiet zone, `heroHit`), so it doesn't vanish as you reach for it; it only counts while the window is calm (not mid-morph).

**Menu** — RV (top-left) is Inter Tight like the menu and morphs to the paper-cut R (yellow) and V (red) on hover. WORK / ABOUT / CONTACT are Inter Tight outlines that morph into RV's colour cut-paper alphabet (thinned; `paper/alphabet.jpg` → `paper/menu-trace.js` → `paper/menu-letters.json`), each letter in its own paper colour. Lit on hover/focus and while its section is on screen. Drawn on a layer above the difference-blended nav so colours stay true. Light mode: pale scraps are darkened/warmed until they read on #f5f5f7 (yellow → mustard) plus a whisper of drop shadow. Every lit letter has a thin page-coloured cut edge (sticker-like) so it separates from busy Work photos. Options canvas: `explore/menu-options.html`.

**Mobile nav** (≤700px) — RV left; theme toggle + menu button (two lines → X) right. The button opens a full-screen menu behind the nav: big WORK / ABOUT / CONTACT (same paper morph; the current section is already paper, press morphs too), email + location at the bottom. Tap closes and glides to the section; X / Esc close; page scroll pauses while open.

**Project pages** — `/work/<slug>` (client-side routes; `npm run serve` uses `serve -s`, and any host needs a rewrite of /work/* to index.html). Clicking the centre Work card (its photo eases in to 104.5% on hover/press, side cards don't) opens its page with a View Transition: the card itself flies into the page's hero (`project-hero`), the rest crossfades, then the title/description/meta rise in. Back ("← All work" label, Esc, browser back, WORK in the nav; lands on that project in Work — placed before paint and held for ~20 frames so nothing drifts it back up; `history.scrollRestoration` is manual) runs the reverse: the hero folds back into the same card, centred in Work. Previous / Next (side by side, before the footer) fly their photo into that page's hero. Before any page change the landing photo is decoded (`landingPhoto`) and the lit menu item mounts already lit, so nothing blinks. Layout (from RV's reference): two-line title (clamp(30px, 3.6vw, 60px), balanced wrap) "Client," + headline (Inter Tight 700, display size) with the description under it (body size), generous space, a rule, then Client / Year / Role in the type scale, then a full-width hero (10px radius) that opens with the mask reveal (window → full, photo 115% → 100%). Content fades away under the menu (`.proj-shade`, eased page-colour fade, 150px). Nav is shared (`SiteNav`); WORK / ABOUT / CONTACT from a project page go back home and land on that section. Content is placeholder in `WORK` until Sanity is wired in (fields: client, headline, year, roles, description).

**Photography pages** — projects with layout "photography" ("Photography" and "NYC & Back"; set per project in Sanity's Layout field) show their Photos as tiles instead of the case-study hero: an even grid (5 cols desktop, 3 tablet, 4 phone — a contact-sheet feel), each photo its own aspect ratio, centred in its row, fade-and-rise in. Tiles use 900px copies in `img/tile/` (regenerate with sips if photos change); the full photo opens in a lightbox (arrows, ←/→, swipe, Esc closes it only). Opening flies the tile into the large photo and closing flies it back into the tile of the photo on screen (`viewMorph`, 0.7s, same easing as page transitions); the full photo is preloaded first. Stepping between photos is instant: the neighbours' full photos (±1, +2) are decoded ahead (`lbLoad`), one not ready yet shows its tile and sharpens, the old photo goes at once (never held underneath — RV) and the new one settles in from 35% opacity over 0.2s. Photo sizes are in `src/photo-sizes.json` so tiles never jump.

**Footers** — only the home page has the big falling-VIGNESH footer. Every other page ends with `MiniFooter`: the same blurred-photo gradient backdrop (fading in from the page colour), with Services (the five disciplines) and Contact (email + location) on the project-details columns.

**About portrait** — desktop (>1100px): beside the story, filling its height but never longer than 2:3 (top-aligned; a long story leaves space below rather than stretching the photo into a strip). Tablets (701–1100px): above the story, 4:5, up to 440px wide. Phones: above the story, 3:4, up to 420px.

**About** — placeholder copy from RV's profile; contact details still `[your email]` / `[Instagram / LinkedIn]`.

## Open items
- Publish the projects in Sanity (they were imported as drafts) and fill in real content; then `npm run build`.
- Contact details in About.

## Performance
- Landing morph: no paper texture overlay any more (removed at RV's request; never put a pattern fill on a moving path). The goo blur is skipped when a name line is wider than 2400 device px (`gooTooBig`), since it re-rasterises the whole line every frame. The preview pane hides this kind of raster cost (rAF stays ~8ms); judge it in a real browser on a big/retina screen.
- Morph outlines are resampled at ~20 units with 1-decimal coordinates (`makeMorph`). The old 4-unit/full-precision paths were ~45 KB per letter per frame and made the landing morph lag. Keep it lean. `makeMorph` also restores each ring's winding (flubber normalises it, which filled counters like O/A/e). Letter cascades are scaled so the last letter reaches 100%.
- Footer backdrop: photos are pre-decoded in idle time after load, and each blurred photo is its own GPU layer (`will-change: opacity`) so the 2.6s crossfades never re-blur. Measured: steady 120 fps through the landing morph, page transitions, footer fall and serif hover.

## Layout width
Content is capped at pentagram.com's max width, 1728px, centred (`--max` in template.html): the nav, project pages (`--side` = max(gutter, (100vw − 1728px) / 2)) and About. Every page's elements size from `--cap` = min(100vw, 1728px) (`capW()` / `MAX_W` in JS): the landing name, hero window and Work cards, the footer word and bottom row; backgrounds and washes still run edge to edge (the Work row's side cards still slide out to the screen edges).
Reading text (project description, Page text, About story): Inter Tight + .012em tracking, line-height 1.65, project description is half the content width (two of the four meta columns, like pentagram.com's half-grid; full width under 760px); Page text and About story keep a 33em measure, a full line between paragraphs, `text-wrap: pretty`.

## Type scale
`--fs-lead` (footer statement) · `--fs-body` (story, About details, tagline, project title, email) · `--fs-ui` 14px (menu, disciplines, buttons) · `--fs-label` 12px (uppercase labels, .08em). Display words (name, VIGNESH, phone menu) sit above. Don't add one-off sizes.

## Preferences
- Keep explanations and step-by-step instructions short.
- Animations: build in HTML; if a video is needed, record the HTML (don't render separately).
- Reels/vertical video: 9:16.
- Routing: "/" and "/work/<slug>" as real paths, except inside the claude.ai share link (host *.claudeusercontent.com, or `?hash-routes` to try it locally), where the route lives in the hash (`#work-<slug>`) because that frame reloads the page if the path changes (`HASH_ROUTES`, `currentRoute`, `routeUrl` in app.jsx).
- Work's empty space: the card cursor's frosted circle shows an arrow instead of the old n-resize cursor — ↑ in the screen's top half (click glides back to the landing), ↓ in the bottom half (click glides on to About). `arrow` state in CardCursor, `.cc-arrow` CSS, bottom-half branch in `backHome`.
- "All work" landing on the landing page: caused by trackpad momentum (scroll-up events keep coming ~1–2s after the swipe) rewinding the scroll-linked home page after it had landed in Work. `swallowInertia()` (called in `navigate`) ignores the wheel for 0.7s after any page change, then until the stream pauses 220ms (max 2s). Scripted clicks never reproduce it — test by dispatching decaying WheelEvents right after the click.
- Project descriptions (`Description`): blank lines in Sanity = paragraphs, single return = line break, a pasted URL becomes a short underlined "View the gallery ↗" / "Visit the site ↗" link on its own line. The header is sized by its text (no min-height), so the gap to the Client/Year rule is one steady step.
- Card cursor goes the moment you scroll out of Work (`inWork` is read from the scroll distance `u`, not `p`, which stops changing at 1).
- Repeated PREV / NEXT: within 1.2s of a pick, any click on that same side of the screen takes another step (`lastPick` / `repeatPick`). The row slides under the pointer, so quick repeats used to land on the gap (gliding to the landing or About) or on the centre card (opening it).
- Card cursor: after pressing PREV / NEXT the word is locked until the pointer moves 10px (`lock` in CardCursor), so the row sliding underneath never flips it to the arrow.
- Page transitions (card → project, back, next, lightbox) use the site's own `glide()` in app.jsx, not the View Transitions API (which blinked in Safari). It freezes a clone of the old page in `.glide-veil` that fades out, while a `.glide-photo` ghost flies from the clicked image to its new place via the Web Animations API. Copied images are made eager/sync-decoding and videos become a canvas of their current frame, or Safari blinks them. At the end the real photo is shown first and the flying copy removed after it has decoded plus two frames (same-frame swap flickered the lightbox in Safari).

Click-driven glides (`glideTo`: photo into Work, scroll cue, WORK nav, arrows, backHome) take a fixed `GLIDE_S` = 1.8s on a sine in-out, matching the other openings/closings (3s felt slow, 1.1s cubic too fast).

About story on desktop (≥1101px): `.story-body` is cut (JS `storyFit`, measured with a ResizeObserver) so the text plus the Read more button end level with the portrait bottom; the portrait is a fixed 2:3 there. Read more animates max-height to the full text (.7s in-out) and pushes the page down; the last lines fade with a mask while cut. Tablets show the full story; phones keep their own collapsible `.story-more`.
Nav links (WORK / ABOUT / CONTACT) and the footer back-to-top use `smoothTo`, which now shares `GLIDE_S` / `glideEase` with `glideTo`, so every in-page trip (into Work, Work to About, back up) is the same 1.8s glide.

Phones / tablets (the blocks at the end of template.html):
- One gutter `--edge` (24px on phones, clamp(20px, 3vw, 38px) above) for nav, About, project pages, menu and footer; the burger sits -8.4px so its lines (not its tap box) are on the gutter; the phone nav grid is `auto 1fr` (the hidden link list left an empty column that pushed the menu 12px in).
- ≤1100px: About story collapses to the first paragraph + Read more (phones and tablets); tablets get a 3-column About grid and a centred footer (disciplines centred, email over "Perth · 2026").
- Previous / Next use a subgrid (label · title · picture rows) so a wrapping title doesn't push its picture lower.
- Touch screens: NO trail and NO paper morph of the landing name (the user turned both off on mobile): the trail's pointermove and the press-and-hold `down` both ignore `pointerType === "touch"`, and there are no touch listeners. Trail images never scale below 0.55 on narrow mouse screens.
- Nav ink (`menu-ink`) is only drawn for a link that has a size: on phones the desktop links are hidden (0×0) and their ink drew the paper letters huge just above the screen, visible under the iPhone status bar.
- Phones: the Work centre card is 72vw with 6vw gaps (calcDims + the `--cw` rule), so the side cards show ~30px previews.
- Phones (≤700px, read once at load as `PHONE`): Work holds 35vh and closes over 110vh (desktop 90 / 170), About is pulled up 68vh (105); About sizes to its content (72px / 56px padding), the footer track is 150vh, and the footer tagline is hidden (plain footer).
- Work backdrop soft images are PNG (Sanity `fm=png`, canvas `toDataURL("image/png")`): a 64px lossy file stretched across a phone showed its compression blocks as squares.
- Work backdrop now matches the footer: CSS blur(40px) over the small pre-blurred PNG (cheap, silky), and each new picture fades in over 1.6s on top of the old one (old held at ~1 opacity via exit 0.999 so AnimatePresence keeps it; rising z-index via `bgLayer`). The footer itself is unchanged (cycles 10 photos every 2.6s).
- Phones: the Work caption subtitle (`.title em`) sits on its own smaller line.
- Phone landing matches the user's reference: `HERO_S` is 0.69 on phones (window ~50% of the screen wide; 0.42 elsewhere, read at load), name idle scale 0.96 (Ravichandran ~60% wide), 20px name-to-window margin; tagline is 12px uppercase, two lines, 28px from the bottom; no scroll arrow on phones.

## Phone smoothness (startup)
- Big photos are sized to the screen (`BIG_W`): 1200px on phones, 1800 on tablets, 2400 on desktop. The 2400px copies decoded ~15MB each on phones.
- Background preloading uses `whenQuiet` (waits 250ms after any scroll/touch, then idle). iPhone Safari has no requestIdleCallback, so the old 300ms timer decoded photos mid-scroll.
- Touch screens: `.stage` is `100svh` (stable) with `overflow: clip visible`, and `.work-bg` reaches down by `100lvh - 100svh`. With 100dvh the whole landing re-centred when Safari's toolbar shrank on the first scroll.
- Phones: the Work exit dissolve blur is capped at 14px (30px on desktop).

## Intro (first visit to the home page)
- The name is the loader: small (`INTRO_S` 0.62), lines together. It waits dim and unfilled until the fonts and the first cover are decoded (at least `HOLD` 0.5s, at most 6s). Then a crisp white edge sweeps left → right through the letters (`fill`, a CSS mask on `.name-wrap`) in one unbroken pass (`PASS_S` 1s). All waiting happens before the fill, never during it: the user rejected pauses mid-fill and staged rhythms.
- The reveal (`iv`, `INTRO_REVEAL_S` 2s, `INTRO_EASE` ease-out) starts the same frame the sweep ends and slows into place: the name grows and the lines part, the window opens from a sliver with the photo settling 112% → 100%, and the nav, ink copies and tagline fade up (CSS 1.4s, same curve).
- `html[data-intro]` (load / reveal) hides the nav plus `.menu-ink`/`.tt-echo` and locks scrolling. Plays once per page load (`introPlayed`), and never on project pages, returns from a project, or with reduced motion. Trail, hold-to-morph and cover cycling wait until it ends.
- Footer backdrops (home + mini footer): use the 900px tiles (`FOOT_BG`), and only 3 imgs are displayed at once (`footCls`: on / under / next; the rest `.off` = display:none). Before this, 10 full-size photos as 70px-blurred GPU layers (~250MB on a 3× phone) were the main cause of lag everywhere.
- Mini footer: `.foot-bg { top: 8vh }`, so no photo reaches its top edge (that showed a sub-pixel hairline across the pager on phones).
