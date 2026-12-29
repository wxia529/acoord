"""Compare six composites from identical ACoord supersampled depth layers."""
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from acoord import load, render, read_grids, renderer
from iso_materials import BASE, GLASS, PALETTES

OUT = Path("blend-F-M5e")
SIZE = (590, 510)
ALPHA = .4
LABELS = ("Legacy", "Linear", "Front only", "Balanced", "Weighted", "Adaptive")
OVERLAY = renderer._overlay


def compare(name, scene, view="top", slab=False):
    layers = []

    def capture(texture, depth):
        rgba = np.frombuffer(texture.read(), np.uint8).reshape(-1, 4)
        ids = np.flatnonzero(rgba[:, 3])
        if ids.size:
            z = np.frombuffer(depth.read(), np.float32)[ids]
            layers.append((ids, rgba[ids, :3].astype("f"), z))
        return ids.size > 0

    def overlay(ctx, target, *args):
        nonlocal base
        base = np.frombuffer(target.read(components=3), np.uint8).reshape(-1, 3)
        OVERLAY(ctx, target, *args, capture=capture, shader=shader, legacy=True)

    base = None
    shader = BASE + GLASS[-1][1] + "\n}\n" + renderer.SHADE[renderer.SHADE.index("in vec3 normal;"):]
    with patch.object(renderer, "_overlay", overlay):
        legacy = render(scene, size=SIZE, view=view, rotate=(0,0,0) if slab else (32,10,0),
                        cell=False, axes=False, opacity=ALPHA, ss=2, mode="back")
    count = np.zeros(len(base), dtype=np.int32)
    for ids, _, _ in layers:
        count[ids] += 1
    active = count > 0
    print(name, count.max(), flush=True)
    w, h = SIZE
    board = Image.new("RGB", (3*(w+2), 2*(h+60)), "#ECF1F7")
    pen = ImageDraw.Draw(board)
    font = ImageFont.truetype("Lato-Bold.ttf", 25)
    for i, label in enumerate(LABELS, 1):
        if i == 1:
            im = legacy
        else:
            result = base.astype("f")
            if i == 5:
                weighted = np.zeros_like(result)
                total = np.zeros((len(base),1), dtype="f")
            for j, (ids, rgb, z) in enumerate(layers):
                # ACoord peels from the opaque depth toward the viewer.
                if i == 5:
                    weight = ALPHA * np.exp(-6*z[:, None])
                    weighted[ids] += weight*rgb
                    total[ids] += weight
                    continue
                alpha = ALPHA
                if i == 3:
                    alpha = ALPHA*(count[ids, None] == j+1)
                elif i == 4:
                    alpha = 1 - np.sqrt(1-ALPHA)
                elif i == 6:
                    alpha = 1 - (1-ALPHA)**(1/count[ids, None])
                result[ids] += alpha*(rgb-result[ids])
            if i == 5:
                coverage = 1-(1-ALPHA)**count[active, None]
                result[active] += coverage*(weighted[active]/total[active]-result[active])
            pixels = np.rint(result).clip(0,255).astype("uint8").reshape(2*h,2*w,3)
            im = Image.fromarray(pixels[::-1]).resize(SIZE, Image.Resampling.LANCZOS)
        im.save(OUT/f"{name}-P{i}.png")
        x, y = (i-1)%3*(w+2), (i-1)//3*(h+60)
        pen.text((x+20,y+29), f"P{i}    {label}", anchor="lm", font=font, fill="#213753")
        board.paste(im,(x+1,y+58))
    board.save(OUT/f"{name}.png")


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    grid = read_grids("difference/density.cube")["0"]
    grid.periodic[:] = True
    slab = grid.window((-66,-66,0),(66,66,319))
    scene = load(slab,iso=.002,colors=PALETTES["F"])
    for view in ("side","top"):
        compare("difference-"+view,scene,view,True)
    for molecule in ("water","benzene"):
        for suffix, level in (("",.02),("-homo",.05)):
            name = molecule+suffix
            compare(name,load(name+".cube",iso=level,colors=PALETTES["F"]))
