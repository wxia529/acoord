"""Run with the FeCu CONTCAR path. Compare geometry at fixed E2 lighting."""
import argparse
from dataclasses import replace
from itertools import product
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from acoord import render
from acoord.appearance import View
from acoord.renderer import _basis
from lighting import JMOL, font, structures
from lighting_refinement import TUNED, e2_light

OUT = Path("proportions")
W, H = 760, 700
BALL = (.34, .40, .48)
BOND = (.10, .075)
FILL = (.90, 1., 1.10)


def compare(key, title, scene, angle, style, refined=False):
    fill = style == "spacefill"
    scales = FILL if fill else BALL
    rods = (None,) if fill else BOND
    if refined:
        cases = [("B", .40, .100), ("E", .40, .075),
                 ("E+", .44, .085), ("F", .48, .075)]
        columns, rows = 2, 2
        dest = Path("proportions-eplus")
    else:
        cases = [(code, scale, bond) for code, (bond, scale) in
                 zip("GHI" if fill else "ABCDEF", product(rods, scales), strict=True)]
        columns, rows = 3, len(rods)
        dest = OUT
    light = e2_light(style)
    colors = JMOL.elements(scene.symbols)[1]
    # Fit once, including the largest display radius. Fixed framing across all panels.
    rot = _basis(scene.cell, "top") @ View(rotate=angle).matrix()
    xy = ((scene.positions - scene.cell.sum(axis=0)/2) @ rot)[:, :2]
    extent = (abs(xy) + scene.radii[:, None]*max(scales)).max(axis=0)
    ppa = float(.46 * min(np.array([W, H])/extent))
    board = Image.new("RGB", (columns*W, 92+rows*(H+78)), "white")
    draw = ImageDraw.Draw(board)
    draw.text((32,46), title, font=font(42), fill="#142D49", anchor="lm")
    draw.text((columns*W-32,46), f"ACoord    /    E2    •    Jmol RGB    •    {style}    •    {ppa:.1f} px/Å",
              font=font(30), fill="#475D77", anchor="rm")
    frames = []
    for index, (code, scale, bond) in enumerate(cases):
        row, col = divmod(index, columns)
        x, y = col*W, 92+row*(H+78)
        base = code in ("B", "H")
        draw.rectangle((x,y,x+W-1,y+77), "#DBEBFF" if (code == "E+" if refined else base) else "#EFF4FA")
        draw.text((x+29,y+39), code, font=font(40), fill="#195DCA", anchor="lm")
        draw.text((x+100,y+39), f"Atom  ×{scale:.2f}", font=font(32),
                  fill="#132E51", anchor="lm")
        if base:
            draw.text((x+391,y+39), "BASE", font=font(22), fill="#195DCA", anchor="mm")
        if bond:
            draw.text((x+W-30,y+39), f"Bond  {bond:.3f} Å", font=font(30),
                      fill="#425876", anchor="rm")
        mat = replace(TUNED, ball_scale=scale, bond_radius=bond or .10, fog_rate=0.)
        variant = replace(scene, material=mat, colors=colors,
                          radii=scene.radii*scale if fill else scene.radii)
        frame = render(variant, dest/"frames"/f"{key}-{code}.png", size=(W,H), ss=2,
                       style=style, _lighting=light, pixels_per_angstrom=ppa,
                       cell=False, rotate=angle)
        board.paste(frame, (x, y+78))
        pixels = np.asarray(frame)
        assert pixels[[0,-1]].min() == pixels[:,[0,-1]].min() == 255
        assert all(not np.array_equal(pixels, other) for other in frames)
        reference = OUT/"frames"/f"{key}-{code}.png"
        if refined and code != "E+" and reference.exists():
            with Image.open(reference) as original:
                np.testing.assert_array_equal(pixels, np.asarray(original))
        frames.append(pixels)
    for x in range(W, columns*W, W):
        draw.line((x,92,x,board.height), "#D7E2EF", width=2)
    board.save(dest/f"{key}-{style}.png")
    print(key, style, len(scene.bonds), len(frames), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("contcar")
    parser.add_argument("--e-plus", action="store_true", help="Compare B, E, E+ and F")
    args = parser.parse_args()
    for key, title, scene, style, angle in structures(args.contcar):
        if style == "ball-stick" or not args.e_plus:
            compare(key, title, scene, angle, style, args.e_plus)
        if key == "03-gold":
            compare(key, title, scene, angle, "ball-stick", args.e_plus)
