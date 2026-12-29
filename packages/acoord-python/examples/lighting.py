"""Run with the FeCu CONTCAR path as argument. Results go to lighting-study/."""
import sys
from dataclasses import replace
from pathlib import Path

import numpy as np
from ase.build import molecule, mx2
from ase.cluster.icosahedron import Icosahedron
from ase.spacegroup import crystal
from PIL import Image, ImageDraw, ImageFont

from acoord import load, render
from acoord.presets import get_preset
from acoord.renderer import FRAG, Light

OUT = Path("lighting-study")
VESTA = get_preset("vesta").material
JMOL = get_preset("jmol")
SATIN = replace(VESTA, ambient=.38, diffuse=.62, gloss=.32, shininess=18,
                bond_gloss=.18, bond_shininess=48)

LEFT = (-.55, .68, 1.)
CASES = [
    (Light("VESTA", fragment=FRAG), VESTA),
    (Light("Jmol", fragment=FRAG), JMOL.material),
    (Light("Front"), SATIN),
    (Light("Upper left", LEFT), SATIN),
    (Light("Upper left", LEFT, .40), SATIN),
    (Light("Upper left", LEFT, .85), SATIN),
]


def structures(path=None):
    """Default showcase uses Cu-MOF. A path reproduces the historical FeCu studies."""
    benzene = molecule("C6H6")
    benzene.center(vacuum=4)
    benzene.pbc = True
    yield "01-benzene", "Benzene", load(benzene), "ball-stick", (22, -12, 12)
    if path is not None:
        yield "02-fecu", "FeCu", load(path), "ball-stick", (0, 0, 0)
    gold = Icosahedron("Au", 3)
    gold.center(vacuum=5)
    gold.pbc = True
    yield "03-gold", "Au₅₅", load(gold), "spacefill", (17, -12, 8)
    slab = mx2("MoS2", size=(4, 3, 1), vacuum=6)
    top = slab.copy()
    top.rotate(180, "z", center="COP")
    top.translate((0, 0, 6.15))
    slab += top
    slab.center(vacuum=5, axis=2)
    # Finite flake in a padded orthogonal cell so each layer has identical bounds.
    slab.set_cell(np.ptp(slab.positions, axis=0) + 10)
    slab.center()
    slab.pbc = True
    yield "04-mos2", "MoS₂   /   Bilayer", load(slab), "ball-stick", (65, 0, -8)
    oxide = crystal(["Ti", "O"], [(0,0,0), (.305,.305,0)], spacegroup=136,
                    cellpar=[4.594,4.594,2.959,90,90,90]).repeat((1,1,2))
    rutile = load(oxide)
    for i, style in enumerate(("ball-stick", "spacefill"), 5):
        yield f"0{i}-rutile", "TiO₂   /   Rutile", rutile, style, (21, -23, 7)
    if path is None:
        yield "07-cumof", "Cu-MOF", load(Path(__file__).with_name("cumof.cif")), "ball-stick", (0, 0, 0)


def font(size, weight="Bold"):
    return ImageFont.truetype(f"/usr/share/fonts/truetype/lato/Lato-{weight}.ttf", size)


def compare(key, title, scene, style, angle):
    scene.colors = JMOL.elements(scene.symbols)[1]
    w, h = 760, 700
    pitch = h + 90
    board = Image.new("RGB", (3*w, 2*pitch+108), "white")
    draw = ImageDraw.Draw(board)
    draw.text((32, 26), title, font=font(48), fill="#122644")
    draw.text((3*w-32, 50), f"ACoord   /   Jmol RGB    •    {style}    •    {len(scene.symbols)} atoms",
              font=font(30), fill="#455B75", anchor="rm")
    images = []
    for i, (light, mat) in enumerate(CASES):
        letter = "ABCDEF"[i]
        x, y = (i%3)*w, 108+(i//3)*pitch
        draw.rectangle((x, y, x+w-1, y+79), fill="#EDF3FA")
        draw.text((x+30,y+39), letter, fill="#225CCF", font=font(42), anchor="lm")
        draw.text((x+97,y+39), light.name, fill="#142E50", font=font(35), anchor="lm")
        note = ["Classic", "Classic", "Satin", "Satin", "AO  0.40", "AO  0.85"][i]
        draw.text((x+w-32,y+39), note, fill="#435B79", font=font(30), anchor="rm")
        # The original curvature also controls bond split geometry. B sets
        # its actual light curvature separately in bind().
        material = replace(mat, ball_scale=.40, bond_radius=.10, curvature=VESTA.curvature,
                           fog_rate=0.)
        image = render(replace(scene, material=material), OUT/"frames"/f"{key}-{letter}.png",
                       _lighting=light, size=(w,h), ss=2, style=style, cell=False, rotate=angle)
        board.paste(image, (x, y+80))
        images.append(np.asarray(image, dtype=float))
    for x in (w, 2*w):
        draw.line((x,108,x,board.height), "#D7E2EF", width=2)
    board.save(OUT/f"{key}.png")
    for a,b in zip(images[3:5], images[4:]):
        assert (a-b).max() > 1 and (b-a).max() <= 4, key
    print(key, len(scene.symbols), len(scene.bonds), flush=True)


if __name__ == "__main__":
    for model in structures(sys.argv[1]):
        compare(*model)
