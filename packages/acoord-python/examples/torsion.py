"""Synthetic ethane torsion scan, with no energy or physical time implied."""

import sys
from contextlib import closing
from pathlib import Path

from ase.build import molecule
from PIL import Image, ImageDraw, ImageFont

from acoord import dihedral, encode_video, load, render_many


def scan():
    ethane = molecule("C2H6")
    # ASE places H2 on C0 and H5, H6, H7 on C1. Rotate only the latter methyl.
    for phi in range(-175, 181, 5):
        atoms = ethane.copy()
        atoms.set_dihedral(2, 0, 1, 5, phi, indices=[5, 6, 7])
        yield load(atoms).style(site=2, color="#047C86").style(site=5, color="#E68A22")


def figures():
    # Only the 72 small conformers are held here. Rendered images are streamed.
    scenes = list(scan())
    try:
        font = ImageFont.truetype("DejaVuSans.ttf", 24)
    except OSError:
        font = ImageFont.load_default()
    with closing(
        render_many(scenes, camera="locked", rotate=(0, 60, 10), size=(520, 400), ss=2)
    ) as images:
        for scene, image in zip(scenes, images, strict=True):
            frame = Image.new("RGB", (520, 464), "white")
            frame.paste(image, (0, 60))
            pen = ImageDraw.Draw(frame)
            x = 32
            for text, color in [("H", "#BC630C"), ("-C-C-", "#213449"), ("H", "#047C86")]:
                pen.text((x, 20), text, fill=color, font=font)
                x += pen.textlength(text, font=font)
            angle = dihedral(scene, 2, 0, 1, 5)
            pen.text((488, 20), f"{angle:+.1f}°", fill="#213449", font=font, anchor="ra")
            pen.line((32, 59, 488, 59), fill="#D6DFE6", width=2)
            yield frame


if __name__ == "__main__":
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("output/torsion.gif")
    encode_video(figures(), path, fps=18)
