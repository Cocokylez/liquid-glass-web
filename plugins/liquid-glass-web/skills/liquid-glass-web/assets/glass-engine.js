/*!
 * glass-engine.js - refracting "liquid glass" for web UI, drawn with WebGL2.
 * Part of the liquid-glass-web skill (Glass Lab, 2026). MIT licence.
 *
 * The page keeps its UI in ordinary HTML. The engine puts one canvas behind it,
 * draws the backdrop (a shader preset, an image, a video or a canvas) and then
 * draws every [data-glass] element as a slab of glass with a curved edge:
 * refraction per colour channel (so edges fringe), Fresnel reflection, rim
 * light, a little frost and a soft shadow. Text and controls stay HTML on top.
 * Without WebGL2 the stage gets .glass-fallback and glass.css shows CSS frost.
 *
 * Load it with a classic script tag pointing at glass-engine.js (works from file://), paste it
 * inline (this file never contains a closing script tag, so inlining is safe), or require()/import
 * it from a bundler. All three set window.LiquidGlass.
 *
 *   const glass = LiquidGlass.create({ stage, backdrop: { preset: 'silk' }, look: 'clear' });
 *
 * See references/engine-api.md in the skill for every option.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LiquidGlass = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_SHAPES = 32;

  /* Looks. ior: index of refraction. dispersion: spread of that index across R/G/B (colour fringes).
     thickness / depth: slab height and gap to the backdrop, CSS px (more = stronger bending).
     frost: blur of the view through the glass (mip level). bevel: curved edge as a share of the
     element's short side. absorb: how much the flat body darkens (text sits there).
     rim: rim light and reflections. shadow: drop shadow under each slab. */
  /* legible: 'light-text' darkens each body just enough, where the backdrop behind it is bright,
     for white text to keep WCAG AA; 'dark-text' lightens it for dark text; false turns it off. */
  const LOOKS = {
    clear:   { ior: 1.5,  dispersion: 0.12, thickness: 18, depth: 56, frost: 0.3, bevel: 0.36, absorb: 0.3,  rim: 1,   shadow: 0.45, legible: 'light-text' },
    crystal: { ior: 1.52, dispersion: 0.16, thickness: 22, depth: 72, frost: 0.3, bevel: 0.36, absorb: 0.34, rim: 1,   shadow: 0.45, legible: 'light-text' },
    frosted: { ior: 1.45, dispersion: 0.05, thickness: 14, depth: 36, frost: 2.6, bevel: 0.3,  absorb: 0.22, rim: 0.8, shadow: 0.4,  legible: 'light-text' },
    bubble:  { ior: 1.33, dispersion: 0.08, thickness: 26, depth: 60, frost: 0.2, bevel: 0.5,  absorb: 0.12, rim: 1,   shadow: 0.35, legible: 'light-text' },
  };

  /* Backdrop presets: four colours (base, body, sheen, highlight) and a CSS stand-in for the fallback. */
  const BACKDROPS = {
    silk: {
      colors: ['#020f06', '#179933', '#9eff80', '#e0ffd1'],
      css: 'radial-gradient(60% 50% at 30% 40%, #179933, transparent 70%), radial-gradient(50% 45% at 75% 65%, #0f6e26, transparent 70%), #020f06',
    },
    aurora: {
      colors: ['#050816', '#14b8a6', '#8b5cf6', '#f0abfc'],
      css: 'radial-gradient(70% 30% at 40% 45%, rgba(20,184,166,.7), transparent 70%), radial-gradient(60% 25% at 65% 62%, rgba(139,92,246,.7), transparent 70%), #050816',
    },
    mesh: {
      colors: ['#ff7a59', '#7c3aed', '#06b6d4', '#fde047'],
      css: 'radial-gradient(60% 60% at 20% 25%, #ff7a59, transparent 70%), radial-gradient(60% 60% at 80% 30%, #7c3aed, transparent 70%), radial-gradient(60% 60% at 30% 80%, #06b6d4, transparent 70%), radial-gradient(50% 50% at 78% 78%, #fde047, transparent 70%), #3b2a6b',
    },
  };

  /* ---------------------------------------------------------------- shaders */

  const VS = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

  const BG_COMMON = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uC0, uC1, uC2, uC3;
uniform vec2 uFocus;   // where light pools (0..1, from the bottom-left)
uniform float uCalm;   // share of the height, from the top, kept calm for headlines (0 = off)
out vec4 frag;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.02 + vec2(17.3, 9.1); a *= 0.5; }
  return v;
}
float calm() {
  if (uCalm <= 0.0) return 0.0;
  return smoothstep(1.0 - uCalm - 0.1, 1.0 - uCalm + 0.04, gl_FragCoord.y / uRes.y);
}
vec3 finish(vec3 col, float k) {
  vec2 p = gl_FragCoord.xy / uRes;
  vec2 c = p - 0.5;
  float pool = smoothstep(0.85, 0.0, length((p - uFocus) * vec2(1.7, 1.0)));
  col *= 0.92 + 0.2 * pool;
  col *= 1.0 - dot(c, c) * 0.5;
  return col * mix(1.0, 0.5, k);
}
`;

  // Silk: a warped wave height field lit like satin folds
  const FS_SILK = BG_COMMON + `
float cloth(vec2 uv, float t) {
  vec2 q = vec2(fbm(uv * 1.1 + vec2(0.0, t)), fbm(uv * 1.1 + vec2(5.2, -t)));
  float w = fbm(uv * 0.8 + q * 1.5 + vec2(t * 0.5, 0.0));
  return sin((uv.x * 1.6 + uv.y * 0.9 + w * 2.6) * 5.2);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes.y;
  float t = uTime * 0.05;
  float e = 1.5 / uRes.y;
  float h = cloth(uv, t);
  float hx = (cloth(uv + vec2(e, 0.0), t) - cloth(uv - vec2(e, 0.0), t)) / (2.0 * e);
  float hy = (cloth(uv + vec2(0.0, e), t) - cloth(uv - vec2(0.0, e), t)) / (2.0 * e);
  vec3 n = normalize(vec3(-hx, -hy, 3.6));
  vec3 L = normalize(vec3(-0.5, 0.6, 0.65));
  float diff = clamp(dot(n, L), 0.0, 1.0);
  float rl = max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0);
  float k = calm();
  vec3 col = mix(uC0, uC1, diff * diff);
  col += (uC2 * pow(rl, 28.0) * 0.8 + uC3 * pow(rl, 90.0) * 0.95) * (1.0 - k);
  col *= 0.8 + 0.2 * (0.5 + 0.5 * h);
  frag = vec4(finish(col, k), 1.0);
}`;

  // Aurora: thin bright ribbons over a night sky, plus a few stars
  const FS_AURORA = BG_COMMON + `
void main() {
  vec2 p = gl_FragCoord.xy / uRes;
  vec2 uv = gl_FragCoord.xy / uRes.y;
  float t = uTime * 0.04;
  float k = calm();
  vec3 col = uC0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float w = fbm(vec2(uv.x * 1.2 + fi * 3.1, t * (0.6 + 0.2 * fi)));
    float y = 0.24 + 0.15 * fi + 0.24 * (w - 0.5) + 0.05 * sin(uv.x * 2.0 + t * 2.0 + fi);
    float d = p.y - y;
    float band = exp(-d * d * 420.0) + 0.3 * exp(-d * d * 40.0);
    vec3 c = i == 0 ? uC1 : (i == 1 ? uC2 : (i == 2 ? uC3 : mix(uC1, uC2, 0.5)));
    col += c * band * (0.45 + 0.55 * fbm(uv * 4.0 + fi + t)) * (1.0 - 0.6 * k);
  }
  col += vec3(step(0.9975, hash(floor(gl_FragCoord.xy / 2.0)))) * 0.45 * (1.0 - k);
  frag = vec4(finish(col, k), 1.0);
}`;

  // Mesh: four soft colour pools with fine ribs, so the glass has something to bend
  const FS_MESH = BG_COMMON + `
void main() {
  vec2 p = gl_FragCoord.xy / uRes;
  float t = uTime * 0.05;
  vec2 a = vec2(0.2 + 0.08 * sin(t * 1.1), 0.25 + 0.08 * cos(t * 0.9));
  vec2 b = vec2(0.8 + 0.08 * cos(t * 0.7), 0.3 + 0.08 * sin(t * 1.3));
  vec2 c = vec2(0.3 + 0.08 * cos(t * 1.2), 0.8 + 0.06 * sin(t));
  vec2 d = vec2(0.75 + 0.06 * sin(t * 0.8), 0.75 + 0.08 * cos(t * 1.1));
  float wa = 1.0 / (0.02 + dot(p - a, p - a)), wb = 1.0 / (0.02 + dot(p - b, p - b));
  float wc = 1.0 / (0.02 + dot(p - c, p - c)), wd = 1.0 / (0.02 + dot(p - d, p - d));
  vec3 col = (uC0 * wa + uC1 * wb + uC2 * wc + uC3 * wd) / (wa + wb + wc + wd);
  float rib = smoothstep(0.9, 1.0, sin((p.x * 1.2 - p.y) * 70.0 + fbm(p * 3.0 + t) * 6.0));
  col = mix(col, col * 1.25 + 0.05, rib * 0.35);
  col += (hash(gl_FragCoord.xy) - 0.5) * 0.02;
  frag = vec4(finish(col, calm()), 1.0);
}`;

  // Media backdrop (image, video, canvas), cover-fitted
  const FS_BLIT = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uRes, uSrcSize;
out vec4 frag;
void main() {
  vec2 p = gl_FragCoord.xy / uRes;
  float ca = uRes.x / uRes.y, sa = uSrcSize.x / max(uSrcSize.y, 1.0);
  vec2 uv = p;
  if (ca > sa) uv.y = (p.y - 0.5) * (sa / ca) + 0.5;
  else uv.x = (p.x - 0.5) * (ca / sa) + 0.5;
  frag = vec4(texture(uSrc, uv).rgb, 1.0);
}`;

  // Glass: per pixel, find the nearest live element, build a beveled height field, refract per channel
  const FS_GLASS = `#version 300 es
precision highp float;
uniform sampler2D uBg;
uniform vec2 uRes;
uniform float uDpr;
uniform int uCount;
uniform vec4 uRect[${MAX_SHAPES}];    // x, y, w, h in CSS px from the canvas top-left
uniform vec4 uShape[${MAX_SHAPES}];   // corner radius, bevel width, always glass (1/0), unused
uniform float uSplit;                  // CSS px: glass only right of this (very negative = everywhere)
uniform float uIOR, uDisp, uThick, uDepth, uFrost, uRefract, uAbsorb, uRim, uShadow, uSolid;
uniform float uLegible;                // 1 = keep white text readable, -1 = keep dark text readable, 0 = off
uniform vec3 uTint;
out vec4 frag;

float luma(vec3 c) { return dot(pow(max(c, vec3(0.0)), vec3(2.2)), vec3(0.2126, 0.7152, 0.0722)); }

vec3 sdgBox(vec2 p, vec2 b, float r) {         // distance + gradient of a rounded box
  vec2 w = abs(p) - (b - r);
  vec2 s = vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
  float g = max(w.x, w.y);
  vec2 q = max(w, 0.0);
  float l = length(q);
  vec3 res = (g > 0.0) ? vec3(l, s * q / max(l, 1e-4))
                       : vec3(g, s * ((w.x > w.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0)));
  res.x -= r;
  return res;
}
vec3 bgAt(vec2 p, float lod) {
  vec2 uv = vec2(p.x * uDpr / uRes.x, 1.0 - p.y * uDpr / uRes.y);
  return textureLod(uBg, clamp(uv, vec2(0.001), vec2(0.999)), lod).rgb;
}
// The colour of one glass element at p: d/grad = its signed distance and gradient, sh = its shape row
vec3 glassColor(vec2 p, float d, vec2 grad, vec4 sh, vec3 bg) {
  float B = max(sh.y, 1.0);
  float x = clamp(-d / B, 0.0, 1.0);
  float xx = max(x, 0.04);
  float root = sqrt(1.0 - (1.0 - xx) * (1.0 - xx));
  float h = uThick * root;
  float slope = (x < 1.0) ? uThick * (1.0 - xx) / root / B : 0.0;
  vec3 n = normalize(vec3(grad * slope, 1.0));
  vec3 I = vec3(0.0, 0.0, -1.0);

  vec3 col;
  vec2 offG = vec2(0.0);                        // where the middle (green) ray lands: what you actually see here
  float iors[3] = float[3](uIOR - uDisp, uIOR, uIOR + uDisp);
  for (int k = 0; k < 3; k++) {
    vec3 T = refract(I, n, 1.0 / iors[k]);
    vec2 off = vec2(0.0);
    if (dot(T, T) > 0.0) {
      off = T.xy / max(-T.z, 0.12) * h;                       // through the slab
      vec3 T2 = refract(T, vec3(0.0, 0.0, 1.0), iors[k]);     // out of its flat back
      off += (dot(T2, T2) > 0.0) ? T2.xy / max(-T2.z, 0.12) * uDepth : T.xy * uDepth * 3.0;
    }
    col[k] = bgAt(p + off * uRefract, uFrost + (1.0 - x) * 1.2)[k];   // a touch more frost toward the rim
    if (k == 1) offG = off * uRefract;
  }

  vec2 toLight = normalize(vec2(-0.55, -0.85));               // upper left (screen y points down)
  float rimBand = (1.0 - smoothstep(4.0, 12.0, -d)) * uRim;  // reflections stay on the rim, clear of labels
  float F = 0.04 + 0.96 * pow(1.0 - clamp(n.z, 0.0, 1.0), 5.0);
  vec3 Rf = reflect(I, n);
  float facing = dot(normalize(Rf.xy + vec2(1e-5)), toLight);
  vec3 env = mix(bg * 0.35 + 0.04, vec3(0.96), smoothstep(-0.2, 0.9, facing));
  col = mix(col, env, clamp(F, 0.0, 1.0) * 0.75 * rimBand);
  vec3 L = normalize(vec3(-0.45, -0.75, 0.55));
  col += pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 70.0) * 0.85 * rimBand;
  col += smoothstep(1.8, 0.2, -d) * (0.16 + 0.55 * max(0.0, dot(grad, toLight))) * uRim;
  float body = smoothstep(6.0, 18.0, -d);
  col *= mix(1.0, 1.0 - uAbsorb, body);                       // the body absorbs a little: text sits there
  if (uLegible != 0.0) {                                      // adapt to what is behind, like an OS glass material
    float keep = pow(1.0 - uAbsorb, 2.2);
    float l0 = luma(bgAt(p + offG, 1.0)) * keep;                                           // ~2px: stars, glints
    float l1 = luma(bgAt(p + offG, 3.0)) * keep, l2 = luma(bgAt(p + offG, 5.0)) * keep;   // ~8px and ~32px around what is seen
    if (uLegible > 0.0) {
      float lb = max(l0, max(l1, l2));                        // 85-100% white text needs the body at or below ~0.11
      if (lb > 0.11) {
        vec3 dimmed = col * pow(0.11 / lb, 1.0 / 2.2);        // keeps the texture, but pale colours go grey
        vec3 around = pow(max(bgAt(p + offG, 7.0), vec3(0.0)), vec3(2.2));             // ~128px average: the scene's hue here
        float la = max(dot(around, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
        around = max(mix(vec3(la), around, 1.5), vec3(0.0));                            // a little more saturated
        la = max(dot(around, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
        vec3 tinted = pow(clamp(around * (0.11 / la), 0.0, 1.0), vec3(1.0 / 2.2));      // that hue at a readable level
        col = mix(col, mix(dimmed, tinted, 0.6), body);
      }
    } else {
      float lb = min(l0, min(l1, l2));                        // dark text needs it at or above ~0.40
      if (lb < 0.4) {
        float t = (0.4 - lb) / (1.0 - lb) * body;
        col = pow(mix(pow(max(col, vec3(0.0)), vec3(2.2)), vec3(1.0), t), vec3(1.0 / 2.2));
      }
    }
  }
  return mix(col, uTint, uSolid * body);                      // reduced transparency: nearly solid body
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  // base layer: top-level glass (nearest wins); over layer: glass nested inside another glass element
  float d = 1e5, ds = 1e5, dO = 1e5, dsN = 1e5;
  vec2 grad = vec2(0.0), gradO = vec2(0.0);
  vec4 sh = vec4(0.0), shO = vec4(0.0);
  for (int i = 0; i < ${MAX_SHAPES}; i++) {
    if (i >= uCount) break;
    vec4 R = uRect[i];
    vec4 S = uShape[i];
    if (S.z < 0.5 && p.x < uSplit) continue;   // left of the compare line: CSS draws it
    vec2 c = R.xy + R.zw * 0.5;
    vec3 g = sdgBox(p - c, R.zw * 0.5, S.x);
    if (S.w < 0.5) {
      if (g.x < d) { d = g.x; grad = g.yz; sh = S; }
      ds = min(ds, sdgBox(p - c - vec2(0.0, 12.0), R.zw * 0.5, S.x).x);
    } else {
      if (g.x < dO) { dO = g.x; gradO = g.yz; shO = S; }
      dsN = min(dsN, sdgBox(p - c - vec2(0.0, 7.0), R.zw * 0.5, S.x).x);
    }
  }
  vec3 bg = bgAt(p, 0.0);
  vec3 col = bg * (1.0 - (1.0 - smoothstep(-16.0, 30.0, ds)) * uShadow);
  if (d < 1.5) {
    vec3 base = glassColor(p, d, grad, sh, bg);
    base *= 1.0 - (1.0 - smoothstep(-10.0, 18.0, dsN)) * uShadow * 0.7;   // nested glass casts a shadow on its parent
    col = mix(col, base, clamp(0.5 - d * uDpr, 0.0, 1.0));
  }
  if (dO < 1.5) col = mix(col, glassColor(p, dO, gradO, shO, bg), clamp(0.5 - dO * uDpr, 0.0, 1.0));
  frag = vec4(col, 1.0);
}`;

  /* ---------------------------------------------------------------- helpers */

  const hexToRgb = hex => {
    const h = String(hex).replace('#', '');
    const v = h.length === 3 ? h.split('').map(c => parseInt(c + c, 16)) : [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    return v.map(x => (isNaN(x) ? 0 : x / 255));
  };

  // border-radius in px; computed style keeps percentages ("50%"), so resolve them against the box
  const radiusPx = (el, w, h) => {
    const raw = getComputedStyle(el).borderTopLeftRadius.split(' ')[0];
    const v = parseFloat(raw) || 0;
    return raw.endsWith('%') ? v / 100 * Math.min(w, h) : v;
  };

  const resolveLook = l => {
    if (typeof l === 'string') return Object.assign({}, LOOKS[l] || LOOKS.clear);
    return Object.assign({}, LOOKS[(l && l.preset) || 'clear'] || LOOKS.clear, l || {});
  };

  /* ---------------------------------------------------------------- measuring (scripts/measure.py) */

  function measurePage(shapes, status) {
    const root = document.documentElement;
    const inView = r => r.width > 1 && r.height > 1 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    const visible = (r, el) => {                     // clip to ancestors that hide overflow (ellipsis text)
      let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
      for (let a = el; a && a !== root; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
          const b = a.getBoundingClientRect();
          x0 = Math.max(x0, b.left); y0 = Math.max(y0, b.top);
          x1 = Math.min(x1, b.right); y1 = Math.min(y1, b.bottom);
        }
      }
      return { left: x0, top: y0, right: x1, bottom: y1, width: x1 - x0, height: y1 - y0 };
    };
    const items = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    for (let n; (n = walker.nextNode());) {
      const el = n.parentElement;
      if (!el || el.closest('script, style, noscript, [hidden], [data-measure="display"]')) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || el.getClientRects().length === 0) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const grp = el.closest('[data-group]');
      for (const raw of range.getClientRects()) {
        const r = visible(raw, el);
        if (!inView(r)) continue;
        items.push({
          text: n.nodeValue.trim().slice(0, 48), x: r.left, y: r.top, w: r.width, h: r.height,
          color: cs.color, size: parseFloat(cs.fontSize), weight: parseInt(cs.fontWeight, 10),
          group: grp ? grp.dataset.group : '',
        });
      }
    }
    const glass = shapes.map(el => {
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      return {
        cls: el.className || el.tagName.toLowerCase(), kind: el.getAttribute('data-glass') || 'slab', group: '',
        x: r.left, y: r.top, w: r.width, h: r.height, inView: inView(r),
        radius: Math.min(radiusPx(el, r.width, r.height), r.width / 2, r.height / 2),
        pad: ['Top', 'Right', 'Bottom', 'Left'].map(s => parseFloat(cs['padding' + s]) || 0),
      };
    });
    return {
      vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio, scrollY,
      font: document.fonts ? document.fonts.status === 'loaded' : true,
      webgl2: status.webgl2, items, glass, checks: [],
    };
  }

  /* ---------------------------------------------------------------- engine */

  function create(options) {
    const opts = Object.assign({
      stage: null, selector: '[data-glass]', look: 'clear', backdrop: { preset: 'silk' },
      split: null, compare: false, maxDpr: 1.5, tint: '#0b0f0d', hooks: true,
    }, options || {});
    const stage = typeof opts.stage === 'string' ? document.querySelector(opts.stage) : opts.stage;
    if (!stage) throw new Error('LiquidGlass.create: options.stage is required');
    stage.classList.add('glass-stage');
    const params = new URLSearchParams(location.search);
    const frozen = params.has('measure') || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const reduceT = matchMedia('(prefers-reduced-transparency: reduce)');

    let canvas = stage.querySelector(':scope > canvas.glass-canvas');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = 'glass-canvas';
      stage.prepend(canvas);
    }
    canvas.setAttribute('aria-hidden', 'true');

    const bd = opts.backdrop || {};
    const preset = BACKDROPS[bd.preset] ? bd.preset : (bd.image || bd.video || bd.canvas ? null : 'silk');
    const colors = preset ? (bd.colors || BACKDROPS[preset].colors).map(hexToRgb) : null;
    let look = resolveLook(opts.look);
    let split = opts.split;
    let refract = 1;
    const status = { webgl2: false, frames: 0, shapes: 0, error: null };

    /* elements */
    let shapes = [];
    const ensureFrost = el => {
      if (el.querySelector(':scope > .glass-frost-clip')) return;
      const clip = document.createElement('i');
      clip.className = 'glass-frost-clip';
      clip.setAttribute('aria-hidden', 'true');
      const frost = document.createElement('i');
      frost.className = 'glass-frost';
      clip.appendChild(frost);
      el.prepend(clip);
    };
    const updateCuts = () => {                   // compare mode: the CSS frost covers each element up to the line
      if (!opts.compare) return;
      const sr = stage.getBoundingClientRect();
      for (const el of shapes) {
        const r = el.getBoundingClientRect();
        const live = split != null && !el.hasAttribute('data-glass-always');
        const cut = live ? Math.max(0, Math.min(r.width, split - (r.left - sr.left))) : 0;
        el.style.setProperty('--glass-cut', cut + 'px');
        el.style.setProperty('--glass-w', r.width + 'px');
        el.style.setProperty('--glass-r', radiusPx(el, r.width, r.height) + 'px');
      }
    };
    const scan = () => {
      shapes = [...stage.querySelectorAll(opts.selector)].slice(0, MAX_SHAPES);
      if (opts.compare) shapes.forEach(ensureFrost);
      status.shapes = shapes.length;
      updateCuts();
    };
    scan();
    const mo = new MutationObserver(muts => {
      if (muts.some(m => m.type === 'attributes' || [...m.addedNodes, ...m.removedNodes].some(n => n.nodeType === 1 && !(n.classList && n.classList.contains('glass-frost-clip'))))) scan();
    });
    mo.observe(stage, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-glass'] });
    const ro = new ResizeObserver(() => { updateCuts(); dirty = true; });
    ro.observe(stage);

    /* fallback */
    let raf = 0, dirty = true;
    const fallback = reason => {
      if (reason) status.error = reason;
      if (reason) console.warn('[LiquidGlass] using the CSS fallback:', reason);
      cancelAnimationFrame(raf);
      stage.classList.add('glass-fallback');
      if (!stage.style.background) {
        if (bd.image) stage.style.background = `url("${bd.image}") center / cover no-repeat`;
        else if (preset) stage.style.background = BACKDROPS[preset].css;
      }
    };

    /* WebGL */
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false });
    let ready = Promise.resolve();
    let destroyFns = [];
    if (!gl) fallback('WebGL2 is not available');
    else {
      try {
        const compile = (type, src) => {
          const s = gl.createShader(type);
          gl.shaderSource(s, src);
          gl.compileShader(s);
          if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
          return s;
        };
        const link = fs => {
          const p = gl.createProgram();
          gl.attachShader(p, compile(gl.VERTEX_SHADER, VS));
          gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
          gl.bindAttribLocation(p, 0, 'aPos');
          gl.linkProgram(p);
          if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
          return p;
        };
        const uniforms = (p, names) => Object.fromEntries(names.map(n => [n, gl.getUniformLocation(p, n)]));

        const pBack = link(preset === 'aurora' ? FS_AURORA : preset === 'mesh' ? FS_MESH : preset ? FS_SILK : FS_BLIT);
        const uB = uniforms(pBack, ['uRes', 'uTime', 'uC0', 'uC1', 'uC2', 'uC3', 'uFocus', 'uCalm', 'uSrc', 'uSrcSize']);
        const pGlass = link(FS_GLASS);
        const uG = uniforms(pGlass, ['uBg', 'uRes', 'uDpr', 'uCount', 'uRect', 'uShape', 'uSplit', 'uIOR', 'uDisp',
          'uThick', 'uDepth', 'uFrost', 'uRefract', 'uAbsorb', 'uRim', 'uShadow', 'uSolid', 'uLegible', 'uTint']);

        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        /* media backdrop */
        let media = null;
        if (!preset) {
          const el = bd.video || bd.canvas || new Image();
          media = { el, kind: bd.video ? 'video' : bd.canvas ? 'canvas' : 'image', tex: gl.createTexture(), w: 0, h: 0, uploaded: false };
          gl.bindTexture(gl.TEXTURE_2D, media.tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          if (media.kind === 'image') {
            if (!/^(data:|blob:)/.test(bd.image)) el.crossOrigin = 'anonymous';
            el.onload = () => { dirty = true; };
            el.onerror = () => fallback(`backdrop image failed to load: ${bd.image}`);
            el.src = bd.image;
          }
        }
        const upload = () => {
          const el = media.el;
          const w = el.videoWidth || el.naturalWidth || el.width, h = el.videoHeight || el.naturalHeight || el.height;
          if (!w || !h || (media.kind === 'video' && el.readyState < 2)) return false;
          gl.bindTexture(gl.TEXTURE_2D, media.tex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
          try {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
          } catch (err) {
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            throw new Error('WebGL cannot read the backdrop (cross-origin, or an image on a file:// page; serve the page over http or use a data: URL): ' + err.message);
          }
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          media.w = w; media.h = h;
          return true;
        };

        /* render target with mipmaps (frost samples blurrier levels) */
        let tex = null, fbo = null, tw = 0, th = 0;
        const target = (w, h) => {
          if (w === tw && h === th) return;
          tw = w; th = h;
          if (tex) gl.deleteTexture(tex);
          if (fbo) gl.deleteFramebuffer(fbo);
          tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texStorage2D(gl.TEXTURE_2D, 1 + Math.floor(Math.log2(Math.max(w, h))), gl.RGBA8, w, h);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          fbo = gl.createFramebuffer();
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        };

        const rects = new Float32Array(MAX_SHAPES * 4), shp = new Float32Array(MAX_SHAPES * 4);
        const t0 = performance.now();
        const animated = !!preset && !frozen && bd.animate !== false;
        const speed = bd.speed == null ? 1 : bd.speed;
        const focus = bd.focus || [0.52, 0.46];
        const tint = hexToRgb(opts.tint);
        let lastSig = '';

        const frame = now => {
          const cssW = canvas.clientWidth, cssH = canvas.clientHeight;
          if (!cssW || !cssH) return;
          const dpr = Math.min(devicePixelRatio || 1, opts.maxDpr);
          const cw = Math.max(1, Math.round(cssW * dpr)), ch = Math.max(1, Math.round(cssH * dpr));
          const cr = canvas.getBoundingClientRect(), sr = stage.getBoundingClientRect();

          let n = 0;
          for (const el of shapes) {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            const rad = Math.min(radiusPx(el, r.width, r.height), r.width / 2, r.height / 2);
            const kind = el.getAttribute('data-glass');
            if (rad < 2 && !el._glassWarned) {     // a square slab is rarely what was meant
              el._glassWarned = true;
              console.warn('[LiquidGlass] a [data-glass] element has no border-radius; give it one (domes need 50%):', el);
            }
            const bevel = el.dataset.glassBevel ? Number(el.dataset.glassBevel)
              : kind === 'dome' ? rad
              : Math.min(64, Math.max(Math.min(rad * 0.85, 24), look.bevel * Math.min(r.width, r.height)));   // big panels keep a flat middle
            const parent = el.parentElement && el.parentElement.closest(opts.selector);
            const nested = parent && stage.contains(parent) ? 1 : 0;   // drawn over its parent glass
            rects.set([r.left - cr.left, r.top - cr.top, r.width, r.height], n * 4);
            shp.set([rad, bevel, el.hasAttribute('data-glass-always') ? 1 : 0, nested], n * 4);
            n++;
          }
          const splitPx = split == null ? -1e6 : split - (cr.left - sr.left);
          const solid = reduceT.matches ? 0.85 : 0;
          const live = media && media.kind !== 'image';
          const sig = [cw, ch, n, splitPx, refract, solid, JSON.stringify(look), Array.from(rects.subarray(0, n * 4)).join()].join('|');
          if (!animated && !live && !dirty && sig === lastSig) return;
          lastSig = sig;
          dirty = false;

          if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
          target(cw, ch);

          /* pass 1: the backdrop into the texture */
          gl.bindTexture(gl.TEXTURE_2D, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.viewport(0, 0, cw, ch);
          gl.useProgram(pBack);
          gl.uniform2f(uB.uRes, cw, ch);
          if (preset) {
            gl.uniform1f(uB.uTime, 7 + (animated ? (now - t0) / 1000 * speed : 0));
            ['uC0', 'uC1', 'uC2', 'uC3'].forEach((u, i) => gl.uniform3fv(uB[u], colors[i] || colors[colors.length - 1]));
            gl.uniform2f(uB.uFocus, focus[0], focus[1]);
            gl.uniform1f(uB.uCalm, bd.calm || 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          } else {
            if (media.kind !== 'image' || !media.uploaded) media.uploaded = upload() || media.uploaded;
            if (media.uploaded) {
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, media.tex);
              gl.uniform1i(uB.uSrc, 0);
              gl.uniform2f(uB.uSrcSize, media.w, media.h);
              gl.drawArrays(gl.TRIANGLES, 0, 3);
            } else {
              gl.clearColor(0.02, 0.02, 0.03, 1);
              gl.clear(gl.COLOR_BUFFER_BIT);
              dirty = true;                       // try again next frame
            }
          }
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.generateMipmap(gl.TEXTURE_2D);

          /* pass 2: the glass over it, to the screen */
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, cw, ch);
          gl.useProgram(pGlass);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.uniform1i(uG.uBg, 0);
          gl.uniform2f(uG.uRes, cw, ch);
          gl.uniform1f(uG.uDpr, cw / cssW);
          gl.uniform1i(uG.uCount, n);
          gl.uniform4fv(uG.uRect, rects);
          gl.uniform4fv(uG.uShape, shp);
          gl.uniform1f(uG.uSplit, splitPx);
          gl.uniform1f(uG.uIOR, look.ior);
          gl.uniform1f(uG.uDisp, look.dispersion);
          gl.uniform1f(uG.uThick, look.thickness);
          gl.uniform1f(uG.uDepth, look.depth);
          gl.uniform1f(uG.uFrost, look.frost);
          gl.uniform1f(uG.uRefract, refract);
          gl.uniform1f(uG.uAbsorb, look.absorb);
          gl.uniform1f(uG.uRim, look.rim);
          gl.uniform1f(uG.uShadow, look.shadow);
          gl.uniform1f(uG.uSolid, solid);
          gl.uniform1f(uG.uLegible, look.legible === 'light-text' ? 1 : look.legible === 'dark-text' ? -1 : 0);
          gl.uniform3fv(uG.uTint, tint);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          status.frames++;
        };

        // one loop; any error (lost context, unreadable backdrop) drops to the CSS fallback
        const tick = now => {
          raf = requestAnimationFrame(tick);
          try { frame(now); } catch (err) { fallback(String(err && err.message || err)); }
        };
        status.webgl2 = true;
        raf = requestAnimationFrame(tick);

        reduceT.addEventListener && reduceT.addEventListener('change', () => { dirty = true; });
        ready = (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => new Promise(done => {
          dirty = true;
          const start = status.frames;
          let waited = 0;
          const wait = () => ((status.frames >= start + 2 || waited++ > 180 || status.error) ? done() : requestAnimationFrame(wait));
          wait();
        }));
        destroyFns.push(() => {
          const ext = gl.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        });
      } catch (err) {
        fallback(String(err && err.message || err));
      }
    }

    const api = {
      stage, canvas,
      get look() { return Object.assign({}, look); },
      setLook(l) { look = Object.assign({}, look, typeof l === 'string' ? resolveLook(l) : l); dirty = true; },
      setSplit(x) { split = x == null ? null : x; updateCuts(); dirty = true; },
      getSplit() { return split; },
      refresh() { scan(); dirty = true; },
      status() { return Object.assign({}, status, { split }); },
      ready,
      destroy() {
        cancelAnimationFrame(raf);
        mo.disconnect();
        ro.disconnect();
        destroyFns.forEach(f => f());
        stage.querySelectorAll('.glass-frost-clip').forEach(n => n.remove());
        canvas.remove();
      },
    };

    if (opts.hooks) {                              // hooks for scripts/measure.py (harmless otherwise)
      window.__lgReady = ready;
      window.__glassOff = () => { refract = 0; dirty = true; };
      window.__glassOn = () => { refract = 1; dirty = true; };
      window.__lgStatus = () => api.status();
      window.__glassMeasure = () => measurePage(shapes, status);
      if (!document.getElementById('glass-measure-style')) {
        const st = document.createElement('style');
        st.id = 'glass-measure-style';
        st.textContent = 'html.notext *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}'
          + 'html.measure *,html.measure *::before,html.measure *::after{transition:none!important;animation:none!important}';
        document.head.appendChild(st);
      }
      if (frozen && params.has('measure')) document.documentElement.classList.add('measure');
    }
    return api;
  }

  /* ---------------------------------------------------------------- compare line */

  // A draggable line between CSS blur (left) and glass (right). Needs create({ compare: true }).
  // handle: a focusable element (gets role=slider); line: optional element for dragging; range: () => [minX, maxX] in stage px.
  function splitter(engine, o) {
    const stage = engine.stage;
    const handle = o.handle, line = o.line;
    const range = o.range || (() => [0, stage.clientWidth]);
    const q = new URLSearchParams(location.search).get('split');
    let frac = q !== null && !isNaN(Number(q)) ? Math.max(0, Math.min(1, Number(q))) : (o.start == null ? 0.5 : o.start);
    let x = 0;
    handle.setAttribute('role', 'slider');
    handle.tabIndex = 0;
    handle.setAttribute('aria-valuemin', '0');
    handle.setAttribute('aria-valuemax', '100');
    if (!handle.getAttribute('aria-label')) handle.setAttribute('aria-label', 'Line between CSS blur and glass');
    const place = px => {
      const [a, b] = range();
      x = Math.max(a, Math.min(b, px));
      frac = (x - a) / ((b - a) || 1);
      stage.style.setProperty('--glass-split', x + 'px');
      engine.setSplit(x);
      const pct = Math.round(frac * 100);
      handle.setAttribute('aria-valuenow', String(pct));
      handle.setAttribute('aria-valuetext', o.valueText ? o.valueText(pct) : `${pct}% CSS blur, ${100 - pct}% glass`);
    };
    const relayout = () => { const [a, b] = range(); place(a + (b - a) * frac); };
    let dragging = false;
    const drag = e => { if (dragging) place(e.clientX - stage.getBoundingClientRect().left); };
    [handle, line].filter(Boolean).forEach(el => {
      el.style.touchAction = 'none';
      el.addEventListener('pointerdown', e => { dragging = true; el.setPointerCapture(e.pointerId); drag(e); e.preventDefault(); });
    });
    addEventListener('pointermove', drag);
    addEventListener('pointerup', () => { dragging = false; });
    handle.addEventListener('keydown', e => {
      const step = e.shiftKey ? 48 : 12;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') place(x - step);
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') place(x + step);
      else if (e.key === 'Home') place(-1e6);
      else if (e.key === 'End') place(1e6);
      else return;
      e.preventDefault();
    });
    addEventListener('resize', relayout);
    if (document.fonts) document.fonts.ready.then(relayout);
    relayout();
    return { set(f) { frac = Math.max(0, Math.min(1, f)); relayout(); }, relayout, get value() { return frac; } };
  }

  return { create, splitter, looks: LOOKS, backdrops: BACKDROPS, MAX_SHAPES };
});
