"""Compare the previous E case with E2. Pass the same FeCu CONTCAR to both studies."""
import sys
from dataclasses import replace
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from acoord import render
from lighting import CASES, JMOL, OUT, Light, font, structures

DEST = Path("lighting-refinement")
ORIGINAL, SATIN = CASES[4]
TUNED = replace(SATIN, ambient=.42, diffuse=.58, gloss=.35, shininess=22, bond_gloss=.20)


def e2_light(style):
    """Selected E2 illumination, with separate strengths for the two models."""
    return Light("Upper left", (-.40, .50, 1.), .45 if style == "spacefill" else .30)


def compare(key, title, scene, style, angle):
    w, h = 760, 700
    board = Image.new("RGB", (2*w, h+140), "white")
    draw = ImageDraw.Draw(board)
    draw.text((28,38), title, font=font(36), fill="#112849", anchor="lm")
    draw.text((2*w-28,38), f"ACoord    /    Jmol RGB    /    {style}",
              font=font(24), fill="#435B79", anchor="rm")
    draw.rectangle((0,76,2*w,139), fill="#EFF4FA")
    scene.colors = JMOL.elements(scene.symbols)[1]
    cases = [("E", ORIGINAL, SATIN), ("E2", e2_light(style), TUNED)]
    frames = []
    for i,(label,light,mat) in enumerate(cases):
        x = i*w
        draw.text((x+28,107), label, font=font(32), fill="#235CD2", anchor="lm")
        draw.text((x+94,107), "Refined" if i else "Original", font=font(26),
                  fill="#162D48", anchor="lm")
        draw.text((x+w-28,107), f"AO   {light.ao:.2f}", font=font(24),
                  fill="#435B79", anchor="rm")
        material = replace(mat, ball_scale=.40, bond_radius=.10, fog_rate=0.)
        path = DEST/"frames"/f"{key}-{label}.png"
        frame = render(replace(scene, material=material), path, _lighting=light,
                       size=(w,h), ss=2, style=style, cell=False, rotate=angle)
        board.paste(frame, (x,140))
        frames.append(np.asarray(frame, dtype=float))
    draw.line((w,76,w,board.height), fill="#D7E2EF", width=2)
    board.save(DEST/f"{key}.png")
    old = OUT/"frames"/f"{key}-E.png"
    if old.exists():
        with Image.open(old) as ref:
            np.testing.assert_array_equal(frames[0], np.asarray(ref))
    mask = frames[0].min(axis=2) < 248
    delta = (frames[1]-frames[0])[mask]
    assert np.abs(delta).mean() > 0
    print(key, "mean change", delta.mean(), "mean absolute change", np.abs(delta).mean())


if __name__ == "__main__":
    for model in structures(sys.argv[1]):
        compare(*model)
