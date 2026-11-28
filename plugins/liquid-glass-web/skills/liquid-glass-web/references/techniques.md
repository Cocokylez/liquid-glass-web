# Techniques, alternatives and pitfalls

## Contents
- [How the engine draws glass](#how-the-engine-draws-glass)
- [Glass over live page content: SVG displacement (Chromium only)](#glass-over-live-page-content-svg-displacement-chromium-only)
- [Classic frosted glass in CSS](#classic-frosted-glass-in-css)
- [Glass lettering](#glass-lettering)
- [Browser support](#browser-support)
- [Pitfalls we hit](#pitfalls-we-hit)

## How the engine draws glass

Two passes per frame on one canvas:

1. **Backdrop** into a texture with mipmaps: a procedural shader (silk, aurora, mesh) or a cover-fitted
   image/video/canvas. Mipmaps give cheap blur levels for frost and for local brightness.
2. **Glass** to the screen. For each pixel the shader finds the nearest glass element (rounded-box
   signed distance, from the element rects the page passes in each frame) and builds a height field:
   flat in the middle, a circular-arc bevel near the edge. From the bevel's slope it gets a surface
   normal, then follows the view ray with Snell's law (`refract`) into the slab, through it, out of
   its flat back and down to the backdrop at `depth` px below. It does this three times, with the
   index of refraction nudged per colour channel (`ior ± dispersion`), so edges split into colour.
   Then: Fresnel reflection of a simple light environment and a specular highlight (kept in the outer
   ~12px), a rim line on edges facing the light (upper left), body absorption, adaptive darkening for
   text, and a soft drop shadow outside the shape. The canvas sits under the HTML, so text and
   controls stay real elements.

Because refraction only moves pixels near the curved edge, a flat middle shows the backdrop almost
unchanged (darkened a little). That is what keeps text readable and is also what makes it look like
thick glass rather than a blur.

## Glass over live page content: SVG displacement (Chromium only)

WebGL cannot see the DOM. When glass must refract live content (a navbar over an article), Chromium
browsers accept an SVG filter inside `backdrop-filter`, and an `feDisplacementMap` can bend the
backdrop. Safari and Firefox ignore it, so keep a plain blur as the fallback. Build one map per element
size (inward sampling keeps samples inside the element, which avoids edge artefacts):

```js
// For each glass element: el.dataset.lg = 'card' | 'circle'; CSS gives it border-radius and a fallback blur.
function radiusPx(el, w, h) { const raw = getComputedStyle(el).borderTopLeftRadius.split(' ')[0]; const v = parseFloat(raw) || 0; return raw.endsWith('%') ? v / 100 * Math.min(w, h) : v; }
function buildDisplacement(el, defs) {
  const w = el.offsetWidth, h = el.offsetHeight, r = Math.min(radiusPx(el, w, h), w / 2, h / 2);
  const circle = el.dataset.lg === 'circle', bezel = circle ? w * 0.36 : Math.min(r + 6, 30), shift = circle ? w * 0.13 : Math.min(r * 0.5 + 6, 18);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'), img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = x + 0.5, py = y + 0.5, qx = Math.abs(px - w / 2) - (w / 2 - r), qy = Math.abs(py - h / 2) - (h / 2 - r);
    const inside = -(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r);
    let nx, ny; if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy); nx = qx / l; ny = qy / l; } else if (qx > qy) { nx = 1; ny = 0; } else { nx = 0; ny = 1; }
    nx *= px < w / 2 ? -1 : 1; ny *= py < h / 2 ? -1 : 1;
    let ox = 0, oy = 0;
    if (inside > 0 && inside < bezel) { const t = 1 - inside / bezel, m = shift * t * t; ox = -nx * m; oy = -ny * m; }   // sample further in
    const i = (y * w + x) * 4;
    img.data[i] = Math.round(127.5 + 127.5 * ox / shift); img.data[i + 1] = Math.round(127.5 + 127.5 * oy / shift); img.data[i + 2] = 128; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const f = el._lgFilter || defs.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'filter'));
  f.id = f.id || 'lg-' + Math.random().toString(36).slice(2);
  el._lgFilter = f;
  for (const [k, v] of Object.entries({ x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, v);
  f.innerHTML = `<feGaussianBlur in="SourceGraphic" stdDeviation="${circle ? 0.4 : 4}" result="soft"/>`
    + `<feImage href="${c.toDataURL()}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>`
    + `<feDisplacementMap in="soft" in2="map" scale="${2 * shift}" xChannelSelector="R" yChannelSelector="G" result="bent"/>`
    + `<feColorMatrix in="bent" type="saturate" values="1.4"/>`;
  el.style.backdropFilter = `url(#${f.id})`;
}
// Only Chromium draws SVG filters in backdrop-filter. userAgentData exists only on secure pages, so fall back to the UA string.
const chromium = navigator.userAgentData ? navigator.userAgentData.brands.some(b => /Chromium/.test(b.brand)) : /\bChrome\/\d+/.test(navigator.userAgent);
```

Keep the SVG that holds the filters rendered (`position:absolute; width:0; height:0; overflow:hidden`),
not `display:none`. Rebuild on resize (ResizeObserver). Add rim light with an overlay (a second canvas
map, or inset box-shadows), and use `--lg-tint` style translucent fills for text panels.

## Classic frosted glass in CSS

The recipe the engine uses for its fallback and for the left side of compare pages:

```css
.frost {
  background: rgba(255, 255, 255, 0.15);
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 16px;
  box-shadow: 0 4px 30px rgba(0, 0, 0, 0.1);
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) { .frost { background: rgba(20, 24, 40, 0.85); } }
@media (prefers-reduced-transparency: reduce) { .frost { background: rgba(20, 24, 40, 0.92); backdrop-filter: none; } }
```

It needs a colourful, detailed backdrop, and white text on it often fails contrast over light colours.

## Glass lettering

A display headline that looks like glass letters: an SVG lighting filter on translucent text. It is
decorative (contrast is low by design): mark it `data-measure="display"` and keep it a real `<h1>`.

```html
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="glass-type" x="-6%" y="-25%" width="112%" height="160%" color-interpolation-filters="sRGB">
  <feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 40 0" result="shape"/>
  <feGaussianBlur in="shape" stdDeviation="7" result="b"/><feOffset in="b" dx="3" dy="10" result="o"/><feFlood flood-color="#0a2c5a" flood-opacity=".28"/><feComposite in2="o" operator="in" result="drop"/>
  <feOffset in="shape" dx="-3" dy="-4" result="up"/><feComposite in="shape" in2="up" operator="out" result="br"/><feGaussianBlur in="br" stdDeviation="1.6" result="brs"/><feFlood flood-color="#0b3466" flood-opacity=".36"/><feComposite in2="brs" operator="in"/><feComposite in2="shape" operator="in" result="shade"/>
  <feOffset in="shape" dx="2" dy="2.5" result="down"/><feComposite in="shape" in2="down" operator="out" result="tl"/><feGaussianBlur in="tl" stdDeviation=".8" result="tls"/><feFlood flood-color="#fff" flood-opacity=".95"/><feComposite in2="tls" operator="in"/><feComposite in2="shape" operator="in" result="rim"/>
  <feGaussianBlur in="shape" stdDeviation="4" result="bump"/><feSpecularLighting in="bump" surfaceScale="5" specularConstant=".9" specularExponent="30" lighting-color="#fff" result="spec"><feDistantLight azimuth="235" elevation="35"/></feSpecularLighting><feComposite in="spec" in2="shape" operator="in" result="sheen"/>
  <feMerge><feMergeNode in="drop"/><feMergeNode in="SourceGraphic"/><feMergeNode in="shade"/><feMergeNode in="sheen"/><feMergeNode in="rim"/></feMerge>
</filter></svg>
<h1 class="glass-type" data-measure="display">Liquid Glass</h1>
<style>.glass-type { font-weight: 700; font-size: clamp(3rem, 1rem + 8vw, 9rem); color: rgba(255,255,255,.36); filter: url(#glass-type); line-height: 1.04; margin-bottom: .2em; }</style>
```

Leave room under it: the drop shadow and descenders reach further than the line box.

## Browser support

| | Engine (WebGL2) | SVG displacement in backdrop-filter | CSS frost |
|---|---|---|---|
| Chrome, Edge, Opera, Brave | yes | yes | yes |
| Firefox | yes | no (blur only) | yes |
| Safari 15+ (macOS, iOS) | yes | no (blur only) | yes (`-webkit-` prefix) |

Performance: one full-stage shader pass with up to 32 shapes. Fine on laptops and phones at
`maxDpr: 1.5`; lower it to 1 for very large stages or weak GPUs. Static backdrops redraw only when
something moves.

## Pitfalls we hit

- **Backdrop roots.** `filter`, `opacity < 1`, `clip-path`, `mask`, `mix-blend-mode` or `backdrop-filter`
  on an ancestor make it a backdrop root: a `backdrop-filter` inside only sees that ancestor's own
  content. Cut CSS frost with an `overflow: hidden` wrapper, not `clip-path`. `z-index` stacking
  contexts are fine.
- **`border-radius` in percent.** `getComputedStyle().borderTopLeftRadius` returns `"50%"`, and
  `parseFloat` reads it as 50px. Resolve percentages against the box (the engine does).
- **file:// pages.** Chrome blocks `<script type="module">` and refuses file:// images to WebGL.
  Use classic scripts, and serve over http when the backdrop is an image.
- **`navigator.userAgentData`** exists only on secure pages (https, localhost); on `data:` or plain
  http it is undefined. Feature checks that rely on it need a fallback.
- **Headless screenshots.** Edge/Chrome `--screenshot` and `--dump-dom` lay a page out at different
  viewport sizes (1440x900 window: 1440x900 vs 1414x807). Measure through DevTools in one session
  with `Emulation.setDeviceMetricsOverride`, as `scripts/capture.mjs` does.
- **Text measured over a hidden overflow.** Ellipsis-truncated text's box extends past what is
  visible; clip each text box to overflow-hiding ancestors before sampling pixels (measure does).
