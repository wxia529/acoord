"""Pass the FeCu CONTCAR path. Compare four display radius tables under E2."""
import csv
import argparse
from dataclasses import replace
from pathlib import Path

import numpy as np
from ase.data import atomic_numbers, covalent_radii
from PIL import Image, ImageDraw

from acoord import render
from acoord.appearance import View, resolve
from acoord.presets import get_preset
from acoord.renderer import _basis
from lighting import JMOL, font, structures
from lighting_refinement import TUNED, e2_light
from proportions import W, H

OUT = Path("radii-study")
# Display candidates in Å for the ten elements in this study only.
# Increase H visibility and reduce crowding at high-coordinate metal sites.
CUSTOM = {"H": .52, "C": .82, "N": .79, "O": .78, "S": 1.01,
          "Ti": 1.19, "Fe": 1.16, "Cu": 1.20, "Mo": 1.23, "Au": 1.28}
LABELS = ["VESTA", "ASE covalent", "ASE compressed", "ACoord trial"]
E_PLUS = replace(TUNED, ball_scale=.44, bond_radius=.085, fog_rate=0.)


def tables(symbols):
    vesta = get_preset("vesta").elements(symbols)[0]
    covalent = np.array([covalent_radii[atomic_numbers[e]] for e in symbols])
    reference = 1.0  # Å
    compressed = reference * (covalent / reference)**.75
    return np.stack([vesta, covalent, compressed, [CUSTOM[e] for e in symbols]])


SPACEFILL_SCALES = (.95, 1., 1.05, 1.10)


def compare(key, title, scene, angle, style, ase_fill=False):
    sticks = style == "ball-stick"
    light = e2_light(style)
    colors = JMOL.elements(scene.symbols)[1]
    radii = tables(scene.symbols)
    dest = OUT
    labels = LABELS
    if ase_fill:
        dest = Path("ase-spacefill")
        labels = [f"ASE  ×{factor:.2f}" for factor in SPACEFILL_SCALES]
        radii = np.outer(SPACEFILL_SCALES, radii[1])
    # Match the E+ study exactly for sticks. Fit spacefill to the largest radii.
    rot = _basis(scene.cell, "top") @ View(rotate=angle).matrix()
    xy = ((scene.positions - scene.cell.sum(axis=0)/2) @ rot)[:, :2]
    margin = scene.radii*.48 if sticks else radii.max(axis=0)
    extent = (abs(xy) + margin[:, None]).max(axis=0)
    ppa = float(.46 * min(np.array([W, H])/extent))
    scale = E_PLUS.ball_scale if sticks else 1.
    board = Image.new("RGB", (2*W, 92+2*(H+78)), "white")
    draw = ImageDraw.Draw(board)
    draw.text((32,46), title, font=font(40), fill="#142D49", anchor="lm")
    subtitle = "Ball & stick   ×0.44   /   0.085 Å" if sticks else "Spacefill   ×1.00"
    if ase_fill:
        subtitle = "Spacefill   /   ASE covalent"
    draw.text((2*W-32,46), f"ACoord   /   E2    •    Jmol RGB    •    {subtitle}",
              font=font(28), fill="#475D77", anchor="rm")
    frames = []
    for i, (label, values) in enumerate(zip(labels, radii, strict=True)):
        code = "ABCD"[i] if ase_fill else f"R{i+1}"
        x, y = (i%2)*W, 92+(i//2)*(H+78)
        draw.rectangle((x,y,x+W-1,y+77), "#EFF4FA")
        draw.text((x+28,y+39), code, font=font(38), fill="#195DCA", anchor="lm")
        draw.text((x+114,y+39), label, font=font(32), fill="#132E51", anchor="lm")
        variant = replace(scene, material=E_PLUS, colors=colors, radii=values)
        np.testing.assert_allclose(resolve(variant, style)[1], values*scale)
        assert variant.bonds is scene.bonds
        frame = render(variant, dest/"frames"/f"{key}-{style}-{code}.png", size=(W,H),
                       ss=2, style=style, _lighting=light, pixels_per_angstrom=ppa,
                       cell=False, rotate=angle)
        board.paste(frame, (x, y+78))
        px = np.asarray(frame)
        assert px[[0,-1]].min() == px[:,[0,-1]].min() == 255
        assert all(not np.array_equal(px, other) for other in frames)
        frames.append(px)
        previous = Path("proportions-eplus/frames")/f"{key}-E+.png"
        if sticks and i == 0 and previous.exists():
            with Image.open(previous) as ref:
                np.testing.assert_array_equal(px, np.asarray(ref))
    draw.line((W,92,W,board.height), "#D7E2EF", width=2)
    board.save(dest/f"{key}-{style}.png")
    print(key, style, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("contcar")
    parser.add_argument("--ase-fill", action="store_true")
    args = parser.parse_args()
    if args.ase_fill:
        for key, title, scene, _, angle in structures(args.contcar):
            if key != "06-rutile":
                compare(key, title, scene, angle, "spacefill", ase_fill=True)
        raise SystemExit
    OUT.mkdir(exist_ok=True)
    with (OUT/"radii.csv").open("w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["element", "style", "R1_A", "R2_A", "R3_A", "R4_A"])
        for symbol, values in zip(CUSTOM, tables(list(CUSTOM)).T, strict=True):
            for style, factor in [("ball-stick", .44), ("spacefill", 1.)]:
                writer.writerow([symbol, style, *(f"{v*factor:.6f}" for v in values)])
    for key, title, scene, original, angle in structures(args.contcar):
        if original == "spacefill" and key != "03-gold":
            continue  # Skip duplicate rutile view in the lighting study.
        for style in ("ball-stick", "spacefill"):
            compare(key, title, scene, angle, style)
