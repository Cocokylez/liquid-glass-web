# liquid-glass-web

**Real, refracting "liquid glass" for web pages: a Claude skill with a small WebGL2 engine.**

**[Live demo →](https://cocokylez.github.io/liquid-glass-web/)** · [Blur vs glass](https://cocokylez.github.io/liquid-glass-web/plugins/liquid-glass-web/skills/liquid-glass-web/assets/compare.html) · [Aurora starter](https://cocokylez.github.io/liquid-glass-web/plugins/liquid-glass-web/skills/liquid-glass-web/assets/starter.html) · [Night player](https://cocokylez.github.io/liquid-glass-web/examples/night-player.html)

Frosted glassmorphism (`backdrop-filter: blur()`) only softens what is behind it. Liquid glass is
thick and nearly clear: the background bends at the curved rim, splits into colour, and the rim
catches the light. CSS cannot bend pixels, so this skill ships a small WebGL2 engine that draws the
glass under ordinary HTML, and a script that measures text contrast and proves the refraction renders.

![Drag the line: CSS blur on the left, refracting WebGL glass on the right](docs/compare.jpg)

| ![Starter template: aurora backdrop, glass card and dome buttons](docs/starter.jpg) | ![Single-file night player](docs/night-player.jpg) |
|---|---|
| [`starter.html`](plugins/liquid-glass-web/skills/liquid-glass-web/assets/starter.html): nav pill, text card and dome buttons | [`night-player.html`](examples/night-player.html): built with the skill from a one-line request, one file |

## What you get

- **`glass-engine.js`**: one classic script (`window.LiquidGlass`), no build step, works from `file://`.
  Mark elements `data-glass` (cards, bars, pills) or `data-glass="dome"` (round buttons). The engine
  draws the backdrop (a silk, aurora or mesh shader, or your own image, video or canvas) and thick glass
  under each element: refraction per colour channel (the rainbow edges), Fresnel reflection, rim light,
  frost, soft shadows, and glass sitting on glass.
- **Readable by default**: the glass darkens itself only where the backdrop behind text is bright,
  keeps highlights on the rim, and follows the system's reduced-motion and reduced-transparency settings.
  Without WebGL2 it falls back to classic CSS frosted glass.
- **A compare mode**: a draggable line between CSS blur and real glass (mouse, touch and keyboard).
- **`measure.py`**: renders your page in headless Chrome or Edge and reports, for desktop and phone,
  every line of text below WCAG AA contrast and whether each glass element really refracts.
- **`SKILL.md` and references**: when to use which technique, the engine API, and readability rules
  that came from measuring real pages.

## Install

### Claude Code, as a plugin

```
/plugin marketplace add Cocokylez/liquid-glass-web
/plugin install liquid-glass-web@liquid-glass-web
```

### Claude Code, as a plain skill

```
git clone https://github.com/Cocokylez/liquid-glass-web
cp -r liquid-glass-web/plugins/liquid-glass-web/skills/liquid-glass-web ~/.claude/skills/
```

Use `.claude/skills/` inside a project instead to share it with that project's team.

### Claude apps

Download `liquid-glass-web.skill` from the [latest release](https://github.com/Cocokylez/liquid-glass-web/releases/latest)
and upload it as a custom skill.

### Other agents

The skill folder is plain Markdown plus files in the `SKILL.md` format, so agents that load skills
that way can use it: copy `plugins/liquid-glass-web/skills/liquid-glass-web` to where your agent
looks for skills.

Then ask for it in your own words, for example:

> make me a music player card with liquid glass buttons, purple night vibe

> our dashboard's glassmorphism looks flat, make the stat cards real glass with rainbow edges

## Use the engine without an AI

Copy `glass-engine.js` and `glass.css` from
[`assets/`](plugins/liquid-glass-web/skills/liquid-glass-web/assets) next to your page:

```html
<link rel="stylesheet" href="glass.css">

<main class="stage">
  <article class="card" data-glass style="border-radius: 28px">...</article>
  <button data-glass="dome" style="border-radius: 50%" aria-label="Play">...</button>
</main>

<script src="glass-engine.js"></script>
<script>
  LiquidGlass.create({
    stage: document.querySelector('.stage'),
    backdrop: { preset: 'aurora' },   // 'silk' | 'aurora' | 'mesh', or { image }, { video }, { canvas }
    look: 'clear',                    // 'clear' | 'crystal' | 'frosted' | 'bubble'
  });
</script>
```

Every option, data attribute and method is in
[`references/engine-api.md`](plugins/liquid-glass-web/skills/liquid-glass-web/references/engine-api.md).
React, Vue and Svelte: create it on mount, call `destroy()` on unmount.

## Check a page

```
python -I plugins/liquid-glass-web/skills/liquid-glass-web/scripts/measure.py path/to/page.html
```

```
VERDICT desktop: 0 of 5 text lines below AA (0 local); 4 of 4 glass elements refract
VERDICT mobile: 0 of 5 text lines below AA (0 local); 4 of 4 glass elements refract
```

It needs Python 3 with Pillow and numpy, Node.js 22 or newer, and Chrome, Edge or Chromium
(`GLASS_BROWSER` points it at one it can't find). Screenshots land next to the report.

## Browser support

| | Liquid glass (WebGL2) | Fallback |
|---|---|---|
| Chrome, Edge, Opera, Brave | yes | |
| Firefox | yes | |
| Safari 15+ (macOS, iOS) | yes | |
| No WebGL2 | | CSS frosted glass |

## Limits

- The glass bends its own backdrop (the shader, image, video or canvas you give it), not live page
  content scrolling behind it. For a glass bar over an article, `references/techniques.md` shows a
  Chromium-only SVG approach and the CSS fallback.
- Up to 32 glass elements per stage. Moving and scaling glass is fine; rotated glass is not supported.

## License

MIT © 2026 Cocokylez. Not affiliated with Apple; "liquid glass" describes a visual style.
