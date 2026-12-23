#!/usr/bin/env python3
"""Axentra manufacturer badge pipeline (development time only, never shipped).

  pip install pillow numpy
  python3 scripts/badge-pipeline/build_badges.py [--only daf,scania] [--check]

1. Downloads each pinned source named in badges.json and verifies its sha256.
2. Rasterises vectors with Chromium (rasterise.cjs).
3. Applies the shared Axentra finish: metal gradient, soft bevel, dark keyline.
4. Trims, downsamples to at most 192 px, writes a metadata-free WebP.
5. Records dimensions and bytes in badges.json (the provenance register).

The recipe never redraws a mark. It selects parts of the source by crop, path or
colour, then recolours or lights them.
"""
from __future__ import annotations

import argparse, hashlib, io, json, re, subprocess, sys, tarfile, urllib.request
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
CACHE = HERE / ".cache"
OUT = 192          # longest edge of a shipped badge
WORK = OUT * 5     # supersampled working size
KEYLINE = (21, 32, 42)

# Vertical light bands, matching the silver used by the approved collection.
SILVER = [(0, "#5a6471"), (.08, "#f6fafc"), (.26, "#b3becb"), (.40, "#ffffff"), (.50, "#8b97a6"),
          (.56, "#4d5866"), (.70, "#95a2b0"), (.89, "#f8fafd"), (1, "#6a7480")]


def rgb(h): return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def tint(h):
    """The same light bands, over a brand colour."""
    c = np.array(rgb(h), float)
    up = lambda k: tuple(c + (255 - c) * k)
    down = lambda k: tuple(c * k)
    return [(0, down(.6)), (.08, up(.38)), (.28, tuple(c)), (.42, up(.26)), (.52, down(.88)),
            (.60, down(.70)), (.78, tuple(c)), (.92, up(.22)), (1, down(.62))]


def gradient(stops, h, w, y0, y1):
    stops = [(p, rgb(c) if isinstance(c, str) else c) for p, c in stops]
    yy, xx = np.mgrid[0:h, 0:w].astype(float)
    # A slight slant, as on the approved vectors.
    t = np.clip((yy - y0 + (xx - w / 2) * .05) / max(1, y1 - y0), 0, 1)
    ps = [p for p, _ in stops]
    return np.stack([np.interp(t, ps, [c[i] for _, c in stops]) for i in range(3)], -1)


def blur(a, r):
    if r <= 0: return a
    img = Image.fromarray((np.clip(a, 0, 1) * 255).astype("uint8"))
    return np.asarray(img.filter(ImageFilter.GaussianBlur(r)), float) / 255


def over(base, colour, alpha):
    """Composite straight-alpha RGBA float arrays."""
    a = alpha[..., None]; ba = base[..., 3:]
    out_a = a + ba * (1 - a)
    out = (colour * a + base[..., :3] * ba * (1 - a)) / np.maximum(out_a, 1e-6)
    return np.concatenate([out, out_a], -1)


def lit(colour, mask, bevel):
    """Light a shape from the top left using its blurred outline as height."""
    if not bevel: return colour
    r = bevel * WORK / 192
    gy, gx = np.gradient(blur(mask, r))
    s = np.clip((gx + gy) * r * 1.5, -1, 1)[..., None]
    return np.where(s > 0, colour + (255 - colour) * s * .75, colour * (1 + s * .55))


def silhouette(alpha):
    """Outer shape with holes filled."""
    h, w = alpha.shape
    img = Image.new("L", (w + 4, h + 4), 0)
    img.paste(Image.fromarray(((alpha > .5) * 255).astype("uint8")), (2, 2))
    ImageDraw.floodfill(img, (0, 0), 128)
    solid = (np.asarray(img)[2:-2, 2:-2] != 128).astype(float)
    return blur(solid, 1.2)


def strip_background(rgba, tol):
    """Remove a flat white canvas connected to the edge. Interior white stays."""
    px = rgba.copy()
    near = (255 - px[..., :3].min(-1)) <= tol
    img = Image.fromarray((near * 255).astype("uint8")).copy()
    h, w = near.shape
    for x in range(0, w, 8):
        for y in (0, h - 1):
            if img.getpixel((x, y)) == 255: ImageDraw.floodfill(img, (x, y), 128)
    for y in range(0, h, 8):
        for x in (0, w - 1):
            if img.getpixel((x, y)) == 255: ImageDraw.floodfill(img, (x, y), 128)
    bg = np.asarray(img) == 128
    keep = blur((~bg).astype(float), 1.0)
    px[..., 3] *= np.clip(keep * 2 - 1, 0, 1)
    return px


def select(px, rule):
    """Soft mask for one part of the artwork."""
    rgb_, a = px[..., :3], px[..., 3]
    if rule == "alpha": return a
    if rule == "silhouette": return silhouette(a)
    if rule == "dark": return a * np.clip((150 - rgb_.max(-1)) / 60, 0, 1)
    if rule == "light": return a * np.clip((rgb_.min(-1) - 130) / 60, 0, 1)
    if rule == "coloured":
        return a * np.clip((rgb_.max(-1) - rgb_.min(-1) - 40) / 50, 0, 1)
    if rule.startswith("rows:"):
        lo, hi = map(float, rule[5:].split("-")); n = a.shape[0]
        m = np.zeros_like(a); m[int(lo * n):int(hi * n)] = 1
        return a * m
    if rule.startswith("near:"):
        d = np.sqrt(((rgb_ - np.array(rgb(rule[5:]))) ** 2).sum(-1))
        return a * np.clip((110 - d) / 50, 0, 1)
    raise ValueError(rule)


def trim(px, thr=.03):
    ys, xs = np.where(px[..., 3] > thr)
    return px[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def load(path: Path) -> np.ndarray:
    a = np.asarray(Image.open(path).convert("RGBA"), float).copy()
    a[..., 3] /= 255
    return a


def resize(px, w, h):
    """Alpha-weighted resize, so transparent pixels never bleed into edges."""
    pm = px.copy(); pm[..., :3] *= pm[..., 3:]; pm[..., 3] *= 255
    ch = [np.asarray(Image.fromarray(pm[..., i].astype("float32"), "F").resize((w, h), Image.LANCZOS)) for i in range(4)]
    out = np.stack(ch, -1); a = np.clip(out[..., 3:] / 255, 0, 1)
    return np.concatenate([np.clip(out[..., :3] / np.maximum(a, 1e-4), 0, 255), a], -1)


def build(b, src_png: Path) -> Image.Image:
    px = load(src_png)
    if b.get("crop"):
        h, w = px.shape[:2]; l, t, r, bt = b["crop"]
        px = px[int(t * h):int(bt * h), int(l * w):int(r * w)]
    if b.get("background"): px = strip_background(px, b["background"])
    px = trim(px)
    pad = round(WORK * .02)
    h, w = px.shape[:2]; k = (WORK - 2 * pad) / max(h, w)
    px = resize(px, max(1, round(w * k)), max(1, round(h * k)))
    if b.get("crisp"):  # small, flat raster source: recover a hard edge after upscaling
        if b["crisp"] == "dark": px[..., 3] *= np.clip((255 - px[..., :3].mean(-1)) / 255, 0, 1); px[..., :3] = 0
        px[..., 3] = np.clip((px[..., 3] - .5) * 6 + .5, 0, 1)
    px = np.pad(px, ((pad, pad), (pad, pad), (0, 0)))
    H, W = px.shape[:2]
    ys = np.where(px[..., 3].max(1) > .1)[0]; top, bottom = ys[0], ys[-1]
    canvas = np.zeros((H, W, 4))
    masks = []
    for layer in b["layers"]:
        m = select(px, layer["part"])
        grow = layer.get("grow", 0) * WORK / 192
        if grow: m = np.clip(blur(m, grow) * 3.2 - .3, 0, 1)
        finish = layer["finish"]
        if finish == "keep": colour = px[..., :3]
        elif finish.startswith("flat:"): colour = np.broadcast_to(np.array(rgb(finish[5:]), float), (H, W, 3))
        else:
            rows = np.where(m.max(1) > .3)[0]
            y0, y1 = (rows[0], rows[-1]) if layer.get("own_light") else (top, bottom)
            colour = gradient(SILVER if finish == "silver" else tint(finish), H, W, y0, y1)
        canvas = over(canvas, lit(colour, m, layer.get("bevel", 1.1)), m)
        masks.append(m)
    # Dark keyline behind everything: keeps silver legible on white.
    line = b.get("keyline", .9) * WORK / 192
    if line:
        union = np.max(masks, 0)
        ring = np.clip(blur(union, line) * 4.2 - .35, 0, 1) * .92
        under = np.zeros((H, W, 4)); under = over(under, np.broadcast_to(np.array(KEYLINE, float), (H, W, 3)), ring)
        canvas = over(under, canvas[..., :3], canvas[..., 3])
    canvas = trim(canvas)
    h, w = canvas.shape[:2]; k = OUT / max(h, w)
    small = resize(canvas, max(1, round(w * k)), max(1, round(h * k)))
    small[..., 3] = np.where(small[..., 3] < .02, 0, small[..., 3]) * 255
    img = Image.fromarray(np.clip(small + .5, 0, 255).astype("uint8"), "RGBA")
    return img.filter(ImageFilter.UnsharpMask(.6, 45, 2)) if b.get("sharpen", True) else img


def original_size(path: Path) -> dict:
    """Format and native size of the untouched source, for the provenance register."""
    if path.suffix != ".svg":
        with Image.open(path) as im: return {"format": im.format.lower(), "width": im.width, "height": im.height, "unit": "px"}
    tag = re.search(r"<svg\b[^>]*>", path.read_text("utf-8", "replace"), re.S).group(0)
    attr = lambda n: (re.search(rf"\b{n}\s*=\s*[\"']([^\"']+)", tag) or [None, ""])[1]
    box = re.split(r"[\s,]+", attr("viewBox").strip())
    w, h = box[2:] if len(box) == 4 else (re.sub("[a-z%]+$", "", attr("width")), re.sub("[a-z%]+$", "", attr("height")))
    return {"format": "svg", "width": round(float(w), 2), "height": round(float(h), 2), "unit": "viewBox"}


def fetch(spec) -> Path:
    CACHE.mkdir(exist_ok=True)
    url, member = spec["url"], spec.get("member")
    if spec.get("path"):  # supplied by hand and committed beside this script
        path = HERE / spec["path"]
        if hashlib.sha256(path.read_bytes()).hexdigest() != spec["sha256"]: sys.exit(f"sha256 mismatch: {path}")
        return path
    path = CACHE / (spec["sha256"][:16] + Path(member or url.split("?")[0]).suffix)
    if not path.exists():
        req = urllib.request.Request(url, headers={"User-Agent": "badge-pipeline/1.0"})
        data = urllib.request.urlopen(req, timeout=60).read()
        if member:
            with tarfile.open(fileobj=io.BytesIO(data)) as t: data = t.extractfile(member).read()
        path.write_bytes(data)
    if hashlib.sha256(path.read_bytes()).hexdigest() != spec["sha256"]:
        path.unlink(); sys.exit(f"sha256 mismatch: {url}")
    return path


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--only"); ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    register = json.loads((HERE / "badges.json").read_text())
    todo = [b for b in register["badges"] if b.get("source") and (not args.only or b["slug"] in args.only.split(","))]
    jobs, inputs = [], {}
    for b in todo:
        f = fetch(b["source"])
        b["source"]["original"] = original_size(f)
        if f.suffix == ".svg":
            out = CACHE / f"{b['slug']}.raster.png"
            jobs.append({"in": str(f), "out": str(out), "size": 1600, "recolour": b["recipe"].get("recolour")})
            f = out
        inputs[b["slug"]] = f
    (CACHE / "jobs.json").write_text(json.dumps(jobs))
    subprocess.run(["node", str(HERE / "rasterise.cjs"), str(CACHE / "jobs.json")], check=True)
    stale = []
    with ProcessPoolExecutor() as pool:
        images = list(pool.map(build, [b["recipe"] for b in todo], [inputs[b["slug"]] for b in todo]))
    for b, img in zip(todo, images):
        buf = io.BytesIO(); img.save(buf, "WEBP", quality=90, alpha_quality=100, method=6)
        target = ROOT / b["file"]
        if args.check:
            if not target.exists() or target.read_bytes() != buf.getvalue(): stale.append(b["slug"])
            continue
        target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(buf.getvalue())
        b["output"] = {"format": "webp", "width": img.width, "height": img.height, "bytes": buf.tell()}
        print(f"{b['slug']:16} {img.width}x{img.height} {buf.tell()} B")
    if args.check:
        sys.exit("stale: " + ", ".join(stale) if stale else 0)
    (HERE / "badges.json").write_text(json.dumps(register, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
