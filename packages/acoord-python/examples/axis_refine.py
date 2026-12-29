"""Fixed C compass trials. Use square canvases to expose edge conflicts."""
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw, ImageOps
from acoord import render, _framing
from acoord._framing import BALANCED, compass, balance
from acoord.appearance import View
from acoord.renderer import _basis
from lighting import font, structures

out = Path("axis-refine")
out.mkdir(exist_ok=True)
styles = {
    "C": BALANCED,
    "C1": replace(BALANCED, optical=True, margin=.03),
    "C2": replace(BALANCED, optical=True, upright=True, spacing=17, margin=.04),
}
size = (724, 724)


def fixed(images, draw, basis, style):
    icon = compass(basis, size, style)
    pad = round(style.margin*min(size))
    anchor = (pad, size[1]-pad-icon.height)
    gap = 12
    # Test the actual compass strokes against a square safety margin.
    mask = np.asarray(ImageOps.expand(icon.getchannel("A"), gap)) > 0
    for axis in (0, 1):
        mask = np.logical_or.reduce([np.roll(mask, d, axis) for d in range(-gap, gap+1)])
    ys, xs = np.nonzero(mask)
    xs += anchor[0]-gap
    ys += anchor[1]-gap
    for fit in range(90, 49, -2):
        if fit not in images:
            with patch.object(_framing, "balance", lambda *args: balance(*args)*fit/90):
                images[fit] = draw(axes=False)
        frame = images[fit]
        ink = np.asarray(frame).min(axis=2) < 255
        y, x = np.nonzero(ink)
        mx = min(36, size[0]-1-x.max()-18)
        my = min(36, y.min()-18)
        for dx, dy in sorted(((a,b) for a in range(mx+1) for b in range(my+1)),
                             key=lambda p: p[0]**2+p[1]**2):
            if ink[np.minimum(ys+dy, size[1]-1), np.maximum(xs-dx, 0)].any():
                continue
            result = Image.new("RGB", size, "white")
            result.paste(frame, (dx,-dy))
            result.paste(icon, anchor, icon)
            return result, fit, dx, dy
    raise ValueError("No clear corner")


def compare(model):
    key, title, original, mode, angle = model
    scene = original.with_preset("acoord")
    basis = scene.cell @ _basis(scene.cell,"top") @ View(rotate=angle).matrix()
    def draw(axes):
        return render(scene, style=mode, rotate=angle, size=size, axes=axes, ss=3)
    images = {90: draw(False)}
    sheet = Image.new("RGB",(2178, 1160),"#EAF0F8")
    pen = ImageDraw.Draw(sheet)
    for i,(code,style) in enumerate(styles.items()):
        if i:
            frame, fit, dx, dy = fixed(images, draw, basis, style)
            print(key,code,fit,dx,dy,flush=True)
        else:
            frame, fit = _framing.add_axes(images[90].copy(), basis, (255,)*3, True, BALANCED), 90
        frame.save(out/f"{key}-{code}.png")
        x = 726*i
        label = ["Adaptive", "Fixed italic", "Fixed upright"][i]
        pen.text((x+18,26),f"{code}    {label}",font=font(28),fill="#1D4265",anchor="lm")
        pen.text((x+700,26),f"{fit}% fit",font=font(24),fill="#48617B",anchor="rm")
        sheet.paste(frame,(x,54))
        sheet.paste(frame.crop((0,534,362,724)).resize((724,380),Image.Resampling.LANCZOS),(x,780))
    sheet.save(out/f"{key}.png")


for model in structures():
    compare(model)
