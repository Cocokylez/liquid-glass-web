"""measure.py - check a liquid-glass page: text contrast, and that the glass really refracts.
Part of the liquid-glass-web skill.

  python -I measure.py page.html [--out DIR] [--view name=WIDTHxHEIGHT[,mobile][?query] ...]

Runs capture.mjs (headless Chrome/Edge at exact viewports; default views desktop=1440x900 and
mobile=390x844,mobile), then for each view:
  * contrast: every line of text against the real pixels behind it (same frame, text hidden),
    worst pixel and 5th percentile, WCAG AA: 4.5:1, or 3:1 for large text (24px+, or 18.66px+ bold).
    "local" failures pass for 95% of the line's pixels: a glint, a highlight band or a line
    crosses a few pixels. Text marked data-measure="display" is skipped (decorative headlines).
  * refraction: mean pixel change in a 2-14px band inside each glass element's edge when the
    refraction is switched off, against the change in its middle. Refracting glass changes
    at the rim and not in the middle.
Prints a VERDICT line per view. Needs Node 22+, Pillow and numpy.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent


def find_node():
    for cand in (os.environ.get("NODE"), shutil.which("node"), r"C:\Program Files\nodejs\node.exe",
                 "/usr/local/bin/node", "/opt/homebrew/bin/node"):
        if cand and Path(cand).exists():
            return cand
    sys.exit("Node.js 22+ not found (set NODE to its path)")


def load(path):
    return np.asarray(Image.open(path).convert("RGB")).astype(np.float64)


def lum(rgb):
    c = rgb / 255.0
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * c[..., 0] + 0.7152 * c[..., 1] + 0.0722 * c[..., 2]


def parse_color(css):
    n = [float(x) for x in re.findall(r"-?\d*\.?\d+", css)]
    return np.array(n[:3]), (n[3] if len(n) > 3 else 1.0)


def clip_box(x0, y0, x1, y1, img):
    h, w = img.shape[:2]
    return max(int(np.ceil(x0)), 0), max(int(np.ceil(y0)), 0), min(int(np.floor(x1)), w), min(int(np.floor(y1)), h)


def text_contrast(item, bare):
    x0, y0, x1, y1 = clip_box(item["x"], item["y"], item["x"] + item["w"], item["y"] + item["h"], bare)
    if x1 - x0 < 2 or y1 - y0 < 2:
        return None
    bg = bare[y0:y1, x0:x1].reshape(-1, 3)
    fg, alpha = parse_color(item["color"])
    shown = alpha * fg + (1 - alpha) * bg          # the text colour as composited over each pixel
    lf, lb = lum(shown), lum(bg)
    ratio = (np.maximum(lf, lb) + 0.05) / (np.minimum(lf, lb) + 0.05)
    return float(ratio.min()), float(np.percentile(ratio, 5))


def rim_centre_change(panel, on, off):
    x0, y0, x1, y1 = clip_box(panel["x"], panel["y"], panel["x"] + panel["w"], panel["y"] + panel["h"], on)
    if x1 - x0 < 8 or y1 - y0 < 8:
        return None, None
    w, h = panel["w"], panel["h"]
    r = min(panel.get("radius", 0), w / 2, h / 2)
    yy, xx = np.mgrid[y0:y1, x0:x1]
    px, py = xx + 0.5 - panel["x"], yy + 0.5 - panel["y"]
    qx = np.abs(px - w / 2) - (w / 2 - r)
    qy = np.abs(py - h / 2) - (h / 2 - r)
    sdf = np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - r
    change = np.abs(on[y0:y1, x0:x1] - off[y0:y1, x0:x1]).mean(axis=2)
    rim = (sdf > -14) & (sdf < -2)
    centre = sdf < -max(34.0, 0.3 * min(w, h))
    return (float(change[rim].mean()) if rim.any() else None,
            float(change[centre].mean()) if centre.any() else None)


def analyse(out, name, data):
    shot = load(out / f"{name}.png")
    bare = load(out / f"{name}-notext.png")
    bare_off = load(out / f"{name}-notext-off.png")
    if (data["vw"], data["vh"]) != (shot.shape[1], shot.shape[0]):
        sys.exit(f"{name}: viewport {data['vw']}x{data['vh']} does not match the screenshot {shot.shape[1]}x{shot.shape[0]}")
    texts = []
    for it in data["items"]:
        c = text_contrast(it, bare)
        if c is None:
            continue
        large = it["size"] >= 24 or (it["size"] >= 18.66 and it["weight"] >= 700)
        need = 3.0 if large else 4.5
        texts.append({"text": it["text"], "group": it["group"], "size": it["size"], "weight": it["weight"],
                      "color": it["color"], "x": round(it["x"]), "y": round(it["y"]),
                      "min": round(c[0], 2), "p5": round(c[1], 2), "need": need,
                      "pass": c[0] >= need, "local": c[0] < need <= c[1]})
    texts.sort(key=lambda t: t["min"] / t["need"])
    glass = []
    for g in data["glass"]:
        if not g["inView"]:
            continue
        rim, centre = rim_centre_change(g, bare, bare_off)
        bends = rim is not None and rim > 0.5 and rim > 3 * (centre or 0)
        glass.append({"element": g["cls"], "kind": g.get("kind"), "rim_change": rim, "centre_change": centre, "bends": bends})
    return {"texts": texts, "glass": glass, "status": data.get("status"), "fonts_ready": data.get("font")}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("page")
    ap.add_argument("--out", help="output folder (default: <page folder>/glass-check/<page name>)")
    ap.add_argument("--view", action="append", default=[], help="name=WIDTHxHEIGHT[,mobile][?query], repeatable")
    args = ap.parse_args()
    page = Path(args.page).resolve()
    out = Path(args.out).resolve() if args.out else page.parent / "glass-check" / page.stem
    out.mkdir(parents=True, exist_ok=True)

    r = subprocess.run([find_node(), str(HERE / "capture.mjs"), str(page), str(out), *args.view],
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    print(r.stdout.strip())
    if r.returncode:
        sys.exit("capture failed:\n" + (r.stderr or "")[-2000:])

    manifest = json.loads((out / "views.json").read_text(encoding="utf-8"))
    report, verdicts = {}, []
    for view in manifest["views"]:
        name = view["name"]
        data = json.loads((out / f"{name}.json").read_text(encoding="utf-8"))["normal"]
        res = analyse(out, name, data)
        report[name] = res
        fails = [t for t in res["texts"] if not t["pass"]]
        print(f"\n=== {name} ({view['width']}x{view['height']}{', ' + view['query'] if view['query'] else ''}) ===")
        print(f"  text: {len(res['texts'])} lines, {len(fails)} below WCAG AA")
        for t in res["texts"][:3] + [f for f in fails if f not in res["texts"][:3]]:
            flag = "ok   " if t["pass"] else ("LOCAL" if t["local"] else "FAIL ")
            print(f"    {flag} {t['min']:5.2f}:1 (p5 {t['p5']:5.2f}, needs {t['need']})  {t['size']:.0f}px/{t['weight']}"
                  f"  at ({t['x']},{t['y']})  {t['text']!r}")
        bends = [g for g in res["glass"] if g["bends"]]
        print(f"  glass: {len(res['glass'])} elements in view, {len(bends)} refract (rim changes, middle doesn't)")
        for g in res["glass"]:
            rim = "  n/a" if g["rim_change"] is None else f"{g['rim_change']:5.1f}"
            mid = "  n/a" if g["centre_change"] is None else f"{g['centre_change']:5.1f}"
            print(f"    {'bends' if g['bends'] else 'flat '} rim {rim} / middle {mid}  {g['element'][:40]}")
        verdicts.append(f"VERDICT {name}: {len(fails)} of {len(res['texts'])} text lines below AA "
                        f"({sum(t['local'] for t in fails)} local); {len(bends)} of {len(res['glass'])} glass elements refract")
    (out / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print()
    print("\n".join(verdicts))
    print(f"screenshots and report: {out}")


if __name__ == "__main__":
    main()
