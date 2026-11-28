# glass-engine.js API

Load: `<script src="glass-engine.js"></script>` (global `LiquidGlass`), or `require('./glass-engine.js')` /
`import './glass-engine.js'` in a bundler (it still sets the global). Include `glass.css` too.

## Contents
- [LiquidGlass.create(options)](#create)
- [Data attributes](#data-attributes)
- [Backdrops](#backdrops)
- [Looks](#looks)
- [Engine methods](#engine-methods)
- [Compare mode and the splitter](#compare-mode-and-the-splitter)
- [Measurement hooks](#measurement-hooks)
- [Frameworks](#frameworks)
- [Fallback and accessibility settings](#fallback-and-accessibility-settings)

## create

```js
const glass = LiquidGlass.create({
  stage,                         // element or selector holding the UI (required)
  selector: '[data-glass]',      // which elements are glass
  backdrop: { preset: 'silk' },  // see Backdrops
  look: 'clear',                 // preset name or { preset?, ...overrides }; see Looks
  compare: false,                // true: CSS frost left of the split line (see Compare mode)
  split: null,                   // stage x (CSS px); glass only to its right. null = glass everywhere
  maxDpr: 1.5,                   // canvas resolution cap (2 is sharper and costs 1.8x the pixels)
  tint: '#0b0f0d',               // body colour used when the user asks for reduced transparency
  hooks: true,                   // window.__glassMeasure etc. for scripts/measure.py
});
```

The stage gets class `glass-stage` (`position: relative; z-index: 0` from glass.css) and a
`canvas.glass-canvas` at `z-index: -1` if it has none. The canvas covers the stage; size the stage
to whatever area should show the backdrop (often the first screen, `min-height: 100vh`).

## Data attributes

| Attribute | Effect |
|---|---|
| `data-glass` | a glass slab shaped by the element's box and `border-radius` (px or %) |
| `data-glass="dome"` | the curve runs all the way in (bubble buttons, pills); use `border-radius: 50%` |
| `data-glass-bevel="20"` | width of the curved edge in CSS px, overriding the look's `bevel` |
| `data-glass-always` | ignore the split line: always WebGL glass (e.g. the splitter handle) |
| `data-measure="display"` | measure.py skips this text (decorative lettering) |
| `data-group="name"` | measure.py groups text lines under this name |

Elements are re-read every frame (position, size, radius), so scrolling, layout changes and CSS
transitions follow automatically. Added or removed `[data-glass]` elements are picked up by a
MutationObserver. At most 32 per stage; extras are ignored. Rotation is not supported.

The slab bevel defaults to `max(min(radius * 0.85, 24), look.bevel * shortSide)`, capped at 64px so
big text panels keep a flat middle.

## Backdrops

```js
backdrop: { preset: 'silk' | 'aurora' | 'mesh',
            colors: ['#base', '#body', '#sheen', '#highlight'],   // optional recolour
            speed: 1,              // animation speed (0 = still)
            animate: true,         // false = still image
            calm: 0,               // share of the stage height, from the top, kept quiet for headlines (0.2 = 20%)
            focus: [0.52, 0.46] }  // where light pools, 0..1 from the bottom-left
backdrop: { image: 'photo.jpg' }   // cover-fitted; same-origin or CORS-enabled; http(s) or data: URL
backdrop: { video: videoElement }  // muted, playsinline, autoplay; updated every frame
backdrop: { canvas: canvasElement }// e.g. your own 2D or WebGL drawing; updated every frame
```

| Preset | Look | Default colours |
|---|---|---|
| `silk` | glossy satin folds, crisp glints on the ridges | deep green, green, lime sheen, pale highlight |
| `aurora` | night sky, thin bright ribbons, a few stars | navy, teal, violet, pink |
| `mesh` | four soft colour pools with fine ribs | coral, violet, cyan, yellow |

Refraction needs detail behind the rims. `silk` and `aurora` have it; `mesh` is soft and reads as
tinted glass. For photos, pick ones with edges and highlights (foliage, city lights, fabric, water).

## Looks

| Look | ior | dispersion | thickness | depth | frost | bevel | absorb | Use for |
|---|---|---|---|---|---|---|---|---|
| `clear` | 1.5 | 0.12 | 18 | 56 | 0.3 | 0.36 | 0.30 | default UI glass |
| `crystal` | 1.52 | 0.16 | 22 | 72 | 0.3 | 0.36 | 0.34 | showpieces: strong bend, visible fringes |
| `frosted` | 1.45 | 0.05 | 14 | 36 | 2.6 | 0.30 | 0.22 | busy backdrops, lots of text |
| `bubble` | 1.33 | 0.08 | 26 | 60 | 0.2 | 0.50 | 0.12 | water-drop buttons, few labels |

All looks also take `rim` (rim light and reflections, 0-1+), `shadow` (0-1) and `legible`
(`'light-text'` default, `'dark-text'`, or `false`). `ior` is the index of refraction; `dispersion`
spreads it across red/green/blue (the fringes); `thickness`/`depth` are the slab height and its gap to
the backdrop in CSS px; `frost` is a mip level (0 sharp, 1 ~2px blur, 3 ~8px); `bevel` is the curved
edge as a share of the element's short side; `absorb` darkens the flat body (0-1).

## Engine methods

```js
glass.setLook({ dispersion: 0.2 });   // or a preset name
glass.setSplit(420);                   // stage px; null = glass everywhere
glass.getSplit();
glass.refresh();                       // re-scan [data-glass] now (normally automatic)
glass.status();                        // { webgl2, frames, shapes, error, split }
glass.ready;                           // Promise: fonts loaded and the first frames drawn
glass.destroy();                       // stop, release WebGL, remove the canvas and frost clips
glass.look;                            // current look (copy)
LiquidGlass.looks; LiquidGlass.backdrops; LiquidGlass.MAX_SHAPES;
```

## Compare mode and the splitter

`create({ compare: true })` adds `<i class="glass-frost-clip"><i class="glass-frost">` inside every
glass element. Left of the split line each element shows the classic glassmorphism recipe
(`blur(16px)`, 15% white, 1px edge), cut exactly at the line; right of it, WebGL glass.

```js
LiquidGlass.splitter(glass, {
  handle: document.querySelector('.split-handle'),   // focusable; gets role=slider, arrow keys, Home/End
  line: document.querySelector('.split-line'),        // optional: also draggable
  range: () => [minX, maxX],                          // stage px the line may travel (default: whole stage)
  start: 0.5,                                         // initial position in the range (URL ?split=0..1 overrides)
  valueText: pct => `${pct}% CSS blur`,               // aria-valuetext
});
```

The splitter sets `--glass-split` (px) on the stage; position the line and handle with it
(`left: calc(var(--glass-split) - 9px)`). Make the handle itself glass with
`data-glass="dome" data-glass-always` and `border-radius: 50%`. See `assets/compare.html`.

## Measurement hooks

With `hooks: true` the engine defines `window.__glassMeasure()`, `__glassOff()` / `__glassOn()`
(refraction off/on), `__lgReady` and `__lgStatus()`, and a style rule for `html.notext`. With
`?measure` in the URL the backdrop freezes so screenshots are repeatable. `scripts/measure.py` relies
on these; they do nothing otherwise. With several engines on a page, the last one created owns them.

## Frameworks

```jsx
// React / Next.js (client component). Put glass-engine.js in public/ and load it once, or import it.
useEffect(() => {
  const glass = window.LiquidGlass.create({ stage: stageRef.current, backdrop: { preset: 'aurora' }, look: 'clear' });
  return () => glass.destroy();
}, []);
```

Vue: create in `onMounted`, destroy in `onUnmounted`. Svelte: in `onMount`, return the destroy.
Server rendering is fine: the engine only runs in the browser.

## Fallback and accessibility settings

- No WebGL2, a lost context, or an unreadable backdrop: the stage gets `.glass-fallback`, the canvas
  hides, the stage background becomes the preset's CSS stand-in (or the image), and every glass
  element gets CSS frost from `glass.css`. `glass.status().error` says why.
- `prefers-reduced-motion: reduce`: the backdrop stops animating.
- `prefers-reduced-transparency: reduce`: glass bodies turn nearly solid (`tint`), rims stay.
- The canvas is `aria-hidden`; nothing about the glass changes the accessibility tree.
