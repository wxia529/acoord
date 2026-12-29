"""Label a water molecule and two images of the same nitrogen in CuMOF."""

import sys
from pathlib import Path

import numpy as np
from ase.build import molecule
from PIL import ImageDraw, ImageFont

from acoord import load, render
from acoord.annotations import angle, annotate, distance


def water():
    scene = load(molecule("H2O"))
    view = render(
        scene, view="end", size=(1050, 740), ss=2, pixels_per_angstrom=340, return_result=True
    )
    labels = [(0, "O", (0, -196)), (1, "H", (157, 0)), (2, "H", (-157, 0))]
    try:
        font = ImageFont.truetype("DejaVuSans.ttf", 28)
    except OSError:
        font = ImageFont.load_default()
    image = annotate(view, labels=labels, scale_bar=0.5, font=font)

    # The chosen view is parallel to the molecular plane. Project only the
    # overlay. Both reported values come from the original 3D atom positions.
    o, h1, h2 = view.project(scene.positions)
    start, end = (np.degrees(np.arctan2(y, x)) for x, y in (h1 - o, h2 - o))
    draw = ImageDraw.Draw(image)
    ink = "#146B70"
    draw.arc((*(o - 169), *(o + 169)), start=start + 12, end=end - 12, fill=ink, width=3)
    draw.text(tuple(o + (0, 211)), f"{angle(scene, 1, 0, 2):.1f}°", ink, font, anchor="mm")
    above = (o + h1) / 2 + (85, -76)
    draw.text(tuple(above), f"{distance(scene, 0, 1):.3f} Å", ink, font, anchor="mm")
    return image


def cumof():
    scene = load(Path(__file__).with_name("cumof.cif"))
    # Only label atoms which own at least one output pixel.
    view = render(scene, size=(940, 940), ss=2, return_result=True, atom_id_map=True)
    nitrogen = (51, (0, -1, 0))
    labels = [
        (51, "N (0, 0, 0)", (0, -80)),
        (43, "Cu", (-98, -76)),
        (nitrogen, f"N (0, -1, 0)     Cu-N  {distance(scene, 43, nitrogen):.3f} Å", (299, 9)),
    ]
    return annotate(view, labels=labels, scale_bar=2)


if __name__ == "__main__":
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("output/annotations")
    folder.mkdir(parents=True, exist_ok=True)
    water().save(folder / "water.png")
    cumof().save(folder / "cumof.png")
