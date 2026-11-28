# Text on glass: why it fails and how to fix it

Glass is see-through by design, so whatever passes behind a label decides its contrast. These rules
come from measuring real pages pixel by pixel (scripts/measure.py); the numbers are from those runs.

## Contents
- [How measure.py judges text](#how-measurepy-judges-text)
- [What fails, with numbers](#what-fails-with-numbers)
- [Fixes, roughly in order of preference](#fixes-roughly-in-order-of-preference)
- [Reading a result](#reading-a-result)

## How measure.py judges text

For every line of text it hides the text (same frame, same layout), takes the real pixels behind the
line's box, composites the text colour over each pixel, and computes WCAG contrast. It reports the
worst pixel (`min`) and the 5th percentile (`p5`). WCAG AA needs 4.5:1, or 3:1 for large text
(24px and up, or 18.66px and up at weight 700+).

- `FAIL`: the line is below the threshold broadly (p5 below it too). Fix it.
- `LOCAL`: 95% of the line passes, a few pixels don't: a glint, a colour fringe, a star, a divider.
  Find it in the screenshot; fix it if it sits inside letters people read, accept it if it is a
  deliberate overlay such as a draggable compare line.

## What fails, with numbers

| Situation | Measured | Why |
|---|---|---|
| Classic frosted sample: white + 80% white text, 15% white glass over a bright blue-purple gradient | 2.1-2.8:1 | the white fill lightens an already light backdrop |
| Clear glass over a bright aurora ribbon, 92% white paragraph | ~2:1 | the ribbon passes straight behind the text |
| Same, after adaptive darkening aimed at pure white | 4.4-4.5:1 | 92% white text needs a darker body than 100% white |
| Specular highlight inside a 27px curved edge, label 12px below the top | 1.5:1 at worst pixel | the highlight band lands behind the label |
| Ghost button with a 14% white fill inside glass | 3.3:1 | its own fill lightens what is behind its label |
| 54px-tall pill: whole height is curved, bright silk bends behind "Browse" | 2.8-4.0:1 | text on the curve sees the brightest bent backdrop |
| Frosted CSS panel after the backdrop around it was brightened | 4.25:1 | the 16px blur pulls in light from outside the panel |
| A 2px divider line crossing a word | 1.15:1 | expected for a compare line; ignore |

## Fixes, roughly in order of preference

1. **Let the engine adapt** (`legible: 'light-text'`, the default). It darkens each body only where
   the backdrop it shows (at ~2, 8 and 32px scales) would push white text below ~5:1. Use
   `'dark-text'` for dark text; it lightens instead.
2. **Text on the flat middle.** The curve is at most 64px wide on slabs (`data-glass-bevel` per
   element). Generous padding keeps labels off it.
3. **Near-white text** (85-100%) on dark glass; near-black on light glass. Avoid 70-80% secondary text.
4. **Dark fills under white labels inside glass** (`rgba(0,0,0,.25-.35)`), never white fills.
   For segmented controls and chips on short pills, wrap them in `.glass-track`.
5. **Raise `absorb`** (0.4-0.5) or switch to the `frosted` look for text-heavy panels on busy backdrops.
6. **Calm the backdrop where headlines sit**: `backdrop: { calm: 0.2 }` (top 20% of the stage), or move
   bright features with `focus`, or recolour with darker `colors`.
7. **Tint the area behind text-heavy UI** (`.glass-screen` or a translucent dark panel background).
   It darkens the CSS-frost and WebGL sides equally, so compare pages stay fair.
8. **Last resort for decorative type**: mark it `data-measure="display"` and keep a real, readable
   heading (or an `aria-label`) for the same content.

## Reading a result

```
VERDICT desktop: 0 of 26 text lines below AA (0 local); 11 of 11 glass elements refract
```

- "glass elements refract": the rim changes when refraction is switched off and the middle doesn't.
  An element reading `flat` usually has no border-radius (square slab with no curve), sits over a
  backdrop with no detail, or is on the CSS side of a compare line.
- Check every view the user will see: at least desktop and mobile; for compare pages also
  `?split=0` (all glass) and `?split=1` (all CSS).
- Then look at the screenshots. A page can pass every number and still look muddy (too much absorb)
  or flat (smooth backdrop, low depth).
