"""Render four E4 compositions. Use --plus to compare C+ with B, C and D."""
import sys
from functools import partial
from itertools import product
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

from acoord import render
from acoord.appearance import View, resolve
from acoord.renderer import _basis
from cell_axes import H, W, INK, compass
from cell_visibility import cell_pass
from lighting import font, structures

OUT = Path("framing")
E4 = partial(cell_pass, alpha=.40, markers=True)


def fit(scene, angle, style, width, fraction, cell=True):
    """Fit the symmetric projected envelope, including full visible spheres."""
    rot = _basis(scene.cell, "top") @ View(rotate=angle).matrix()
    _, radii, _, visible = resolve(scene, style)
    pos = (scene.positions[visible] - scene.cell.sum(axis=0) / 2) @ rot
    extent = (abs(pos) + radii[visible, None]).max(axis=0)
    if cell:
        box = (np.array(list(product((0, 1), repeat=3))) - .5) @ scene.cell @ rot
        extent = np.maximum(extent, abs(box).max(axis=0))
    return float(.5 * fraction * min(width / extent[0], H / extent[1]))


def place_axis(frame, glyph):
    """Keep the compass entirely within blank space, preferring bottom left."""
    for width in (190, 160, 135, 115, 95):
        icon = glyph.resize((width, round(width * 200 / 190)), Image.Resampling.LANCZOS)
        icon = icon.crop(ImageChops.invert(icon).getbbox())
        for x in (18, W-icon.width-18):
            for y in (H-icon.height-18, 18):
                region = frame.crop((x-10, y-10, x+icon.width+10, y+icon.height+10))
                if region.convert("L").getextrema()[0] == 255:
                    frame.paste(icon, (x, y))
                    return
    raise ValueError("No clear corner for compass")


def balanced(draw, glyph, initial_scale):
    """Measure the full E4 projection, then frame it with a fixed bottom-left axis."""
    def bounds(image):
        return ImageChops.invert(image).getbbox()

    # A white-background measurement pass includes bonds, replicas and cell ink.
    # Render afresh at the selected scale to keep the 4 px nodes and line widths.
    probe = draw(size=(W, H), cell=True, pixels_per_angstrom=initial_scale)
    l, t, r, b = bounds(probe)
    if min(l, t, W-r, H-b) <= 0:
        raise ValueError("Measurement viewport too small")
    icon = glyph.crop(bounds(glyph))
    anchor = (18, H-18-icon.height)
    # Reserve a 12 px gap around the actual strokes of the compass.
    mask = ImageOps.expand(ImageChops.invert(icon.convert("L")), 12)
    mask = np.asarray(mask.filter(ImageFilter.MaxFilter(25))) > 0
    for percent in range(90, 49, -2):
        scale = initial_scale * percent / 100 * min(W/(r-l), H/(b-t))
        # Overscan allows an off-centre crystal to be recentered without clipping.
        size = tuple(2*int(np.ceil(max(dim/2, dim/2*scale/initial_scale))) for dim in (W, H))
        full = draw(size=size, cell=True, pixels_per_angstrom=scale)
        x0, y0, x1, y1 = bounds(full)
        assert min(x0, y0, size[0]-x1, size[1]-y1) > 0
        content = full.crop((x0, y0, x1, y1))
        x, y = (W-content.width)//2, (H-content.height)//2
        # Pan right only as far as needed. Preserve a minimum canvas margin.
        for dx in range(min(60, x-18)+1):
            sx, sy = anchor[0]-12-x-dx, anchor[1]-12-y
            region = ImageChops.invert(content).crop((sx, sy, sx+mask.shape[1], sy+mask.shape[0]))
            if np.any(np.asarray(region)[mask]):
                continue
            frame = Image.new("RGB", (W, H), "white")
            frame.paste(content, (x+dx, y))
            frame.paste(icon, anchor, ImageChops.invert(icon.convert("L")).point(lambda v: 255 if v else 0))
            print(f"C+ {percent}% target, content {content.size}, pan {dx}px", flush=True)
            return frame, percent
    raise ValueError("Cannot fit the fixed compass")


def compare(key, title, original, style, angle, plus=False):
    scene = original.with_preset("acoord")
    draw = partial(render, scene, rotate=angle, style=style, ss=3, _cell_pass=E4)
    glyph = compass(scene.cell, angle, 4)
    board = Image.new("RGB", (2*W, 90+2*(H+72)), "white")
    pen = ImageDraw.Draw(board)
    pen.text((32, 44), title, font=font(42), anchor="lm", fill=INK)
    pen.text((2*W-32, 44), f"ACoord    /    {style}    /    E4    /    Framing",
             font=font(30), anchor="rm", fill="#53647C")
    panels = []
    if plus:
        frame, percent = balanced(draw, glyph, fit(scene, angle, style, W, .78))
        panels.append(("C+", "Balanced", f"{percent}% fit", frame))
    else:
        baseline = Image.new("RGB", (W, H), "white")
        baseline.paste(draw(size=(W-166, H), cell=True), (166, 0))
        baseline.paste(glyph, (0, H-200))
        panels.append(("A", "Original", "Side margin", baseline))
    for code, label, fraction in (("B", "Centered", .78), ("C", "Tight", .94)):
        scale = fit(scene, angle, style, W, fraction)
        frame = draw(size=(W, H), cell=True, pixels_per_angstrom=scale)
        place_axis(frame, glyph)
        panels.append((code, label, f"{fraction:.0%} fit", frame))
    detail = Image.new("RGB", (W, H), "white")
    scale = fit(scene, angle, style, W-200, .93, cell=False)
    detail.paste(draw(size=(W-200, H), cell=False, pixels_per_angstrom=scale), (200, 0))
    detail.paste(draw(size=(200, 200), cell=True), (0, 10))
    place_axis(detail, glyph)
    panels.append(("D", "Structure", "Cell inset", detail))
    if plus:
        panels = [panels[1], panels[2], panels[3], panels[0]]
    for i, (code, label, note, panel) in enumerate(panels):
        x, y = i%2*W, 90+i//2*(H+72)
        pen.rectangle((x, y, x+W-1, y+71), fill="#D9F3EF" if code == "C+" else "#EDF3FA")
        pen.text((x+28, y+36), code, font=font(36), anchor="lm", fill="#215CC6")
        pen.text((x+106, y+36), label, font=font(32), anchor="lm", fill=INK)
        pen.text((x+W-30, y+36), note, font=font(28), anchor="rm", fill="#485D79")
        panel.save(OUT/"frames"/f"{key}-{code}.png")
        board.paste(panel, (x, y+72))
    pen.line((W, 90, W, board.height), fill="#D5DFEC", width=2)
    board.save(OUT/f"{key}.png")
    print(key, flush=True)


if __name__ == "__main__":
    plus = "--plus" in sys.argv[1:]
    if plus:
        OUT = Path("framing-plus")
    (OUT/"frames").mkdir(parents=True, exist_ok=True)
    for model in structures():
        compare(*model, plus=plus)
