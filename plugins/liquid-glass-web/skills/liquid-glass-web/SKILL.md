---
name: liquid-glass-web
description: Build real, refracting "liquid glass" UI on web pages - glass that bends and colour-splits the background like Apple's Liquid Glass, not just blurs it. Ships a WebGL2 engine that draws thick glass under ordinary HTML (cards, pills, round bubble buttons, nav bars, docks) over a shader, image or video backdrop, with a CSS fallback, a draggable "CSS blur vs real glass" comparison, and a script that measures text contrast and proves the refraction renders. Use this whenever someone wants liquid glass, real glass, refraction, glass that bends or distorts what is behind it, rainbow or chromatic glass edges, iOS 26 / visionOS style glass on the web, or glass bubble buttons, or says their glassmorphism looks flat or blurry - even if they only ask to "make it glassy" for a landing page, player, dashboard or portfolio.
---

# Liquid glass for the web

Frosted glassmorphism (`backdrop-filter: blur()`) only softens what is behind it. Liquid glass is thick
and nearly clear: the background bends at the curved rim, splits into colour, and the rim catches the
light. CSS cannot bend pixels, so this skill ships a small WebGL2 engine that draws the backdrop and
the glass on one canvas under your HTML. Text and controls stay real HTML on top.

It also ships a measuring script, because glass breaks two things a screenshot hides: text contrast
(a bright streak behind a label) and the effect itself (it silently falls back to flat glass).

## What's here

| Path | What it is |
|---|---|
| `assets/glass-engine.js` | the engine: one classic script, `window.LiquidGlass`, no build step, works from file:// |
| `assets/glass.css` | stage/canvas layering, compare-mode frost, no-WebGL fallback, two readability helpers |
| `assets/starter.html` | minimal page: nav pill, text card, three dome buttons on an aurora backdrop |
| `assets/compare.html` | "blur or bend": a draggable line between CSS blur and WebGL glass on a phone UI |
| `scripts/measure.py` (+ `capture.mjs`) | contrast and refraction check in headless Chrome/Edge |
| `references/engine-api.md` | every option, data attribute, method, backdrop and look |
| `references/legibility.md` | why text on glass fails, the fixes, and how to read the measurements |
| `references/techniques.md` | how the shader works, SVG/CSS alternatives, glass type, browser support, pitfalls |

## Pick the approach before writing code

- **The backdrop is yours** (a generated background, a photo, a video, a canvas): use the engine.
  This is the normal case and it runs anywhere WebGL2 does (Chrome, Edge, Firefox, Safari).
- **Glass over live page content** (a sticky bar over a scrolling article): the engine cannot see DOM
  content. Use CSS frost, or the SVG displacement refraction in `references/techniques.md`
  (Chromium only). Say which one you used and why.
- **A native iOS/macOS app**: wrong skill; SwiftUI has `.glassEffect()`.

## Workflow

1. **Copy** `assets/glass-engine.js` and `assets/glass.css` next to the page (or into the project's
   public/static folder). Start from `starter.html` or `compare.html` when one fits the request.
   If the user wants a single HTML file, paste both into the page instead (a `<style>` and a
   classic `<script>`); they are plain text and still work from file://.
2. **Structure.** One stage element holds the UI (and optionally a `<canvas class="glass-canvas">`;
   the engine adds one if missing). Mark glass with `data-glass` (a slab: cards, bars, pills) or
   `data-glass="dome"` (round buttons, bubbles). Every glass element needs a `border-radius` -
   the engine reads it to shape the glass (`50%` for domes); with none you get square slabs and a
   console warning. Glass elements stay transparent: no background, border or backdrop-filter.
3. **Create** it after the markup:
   ```html
   <link rel="stylesheet" href="glass.css">
   ...
   <script src="glass-engine.js"></script>
   <script>
     const glass = LiquidGlass.create({
       stage: document.querySelector('.stage'),
       backdrop: { preset: 'silk' },      // or 'aurora' | 'mesh', { colors: [...] }, { image: 'bg.jpg' }, { video: el }
       look: 'clear',                     // or 'crystal' | 'frosted' | 'bubble', or { ...overrides }
     });
   </script>
   ```
   In React/Next/Vue, create it in a mount effect and call `glass.destroy()` on unmount
   (details and every option: `references/engine-api.md`).
4. **Choose the backdrop for the effect.** Refraction is only visible where the backdrop has detail
   behind a rim: folds, ribbons, stripes, highlights, a photo. A smooth gradient makes thick glass look
   like a tinted panel. Recolour a preset with `colors: [base, body, sheen, highlight]` to match a brand.
5. **Tune the look** with `glass.setLook({ dispersion, depth, thickness, frost, absorb })`. More
   `depth`/`thickness` bends harder; more `dispersion` splits more colour; `frost` blurs the view.
6. **Keep text readable** (rules below), then **measure**:
   ```
   python -I <skill-dir>/scripts/measure.py path/to/page.html
   ```
   It serves the page's folder over a local port (so images load into WebGL), renders desktop
   1440x900 and mobile 390x844 (`--view name=WxH[,mobile][?query]` for more, e.g. `?split=0`), and
   prints per view: text lines below WCAG AA and how many glass elements refract. Fix every `FAIL`.
   `LOCAL` means 95% of that line passes and a few pixels don't (a glint, a fringe, a divider line):
   look at where it is and decide. Then open the screenshots in the output folder and look at them -
   the numbers can't tell you whether it looks good.
7. **Report** what you built, that the glass needs WebGL2 (CSS frost otherwise), and the measured
   result per view. If a reference demo was the inspiration, keep its branding and copy out of yours.

## Readability rules (why: measured on real pages)

The engine already does three things for text: reflections and highlights stay in the outer ~12px of
each element, the flat body absorbs a little light (`absorb`), and `legible: 'light-text'` (the
default) darkens a body only where the backdrop behind it is bright, like an OS glass material.
Use `legible: 'dark-text'` when the text on glass is dark. On top of that:

- **Put text on the flat middle.** Slabs curve within at most 64px of their edge (`data-glass-bevel`
  sets it per element). Keep padding generous so labels sit inside the flat part; text on the curve
  sits over bent, brightest-edge backdrop.
- **Use white or near-white text** (85-100%) on dark glass, near-black on light glass. 80% white
  secondary text is where frosted designs usually fail.
- **Fills inside glass go dark under white labels.** A ghost button with a 14% white fill measured
  3.3:1; with a 30% black fill it passes. Short pills (under ~56px) curve all the way across, so put
  segmented controls on a dark track (`.glass-track`).
- **Keep headline areas calm.** Bright glints behind small text fail even when the average passes:
  use `backdrop: { calm: 0.2 }` to quiet the top 20% of the stage, or a scrim.
- **A divider or decorative line crossing a word** shows as a `FAIL` on that word; that is expected
  for a draggable compare line, not a defect.
- Decorative glass lettering (SVG lighting filter, see techniques) is not readable text: mark it
  `data-measure="display"` and keep the real heading accessible.

`references/legibility.md` has the numbers behind each rule and more fixes.

## Gotchas

- `<script type="module">` from file:// is blocked in Chrome; the engine is a classic script so
  pages open by double-click. Image backdrops still need http (or a `data:` URL): Chrome will not
  hand a file:// image to WebGL, and the engine falls back to CSS frost with a console warning.
- Up to 32 glass elements per stage. Translate and scale are fine; rotated glass is not supported.
- Never put `filter`, `opacity < 1`, `clip-path` or `mask` on an ancestor of CSS-frost elements:
  `backdrop-filter` then sees nothing. Stacking contexts (`z-index`) and `overflow: hidden` are fine.
- `prefers-reduced-motion` freezes the backdrop; `prefers-reduced-transparency` makes glass bodies
  nearly solid. Both are automatic.
- With no WebGL2 the stage gets `.glass-fallback`, the canvas hides, and `glass.css` gives every glass
  element the classic frosted recipe over a CSS version of the backdrop.
