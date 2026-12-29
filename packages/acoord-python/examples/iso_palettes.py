"""Run beside water.cube, benzene.cube, their -homo cubes and difference/density.cube."""
from pathlib import Path
from functools import partial
from unittest.mock import patch
from acoord import renderer
from dataclasses import replace
from PIL import Image, ImageDraw, ImageFont
from acoord import load, render, read_grids

out = Path("palettes")
out.mkdir(exist_ok=True)
palettes = [
    ("VESTA", "FFFF00", "00FFFF"), ("Amber Cyan", "FFB51B", "00C7D9"),
    ("Gold Azure", "F5C542", "3488F5"), ("Coral Teal", "EF665B", "12B8AA"),
    ("Red Blue", "E54848", "3478E5"), ("Violet Mint", "9766E8", "22C99A"),
]


@patch.object(renderer, "_overlay", partial(renderer._overlay, legacy=True))
def compare(name, scene, slab=False):
    w, h = 590, 510
    board = Image.new("RGB", (3*(w+2), 2*(h+60)), "#ECF1F7")
    pen = ImageDraw.Draw(board)
    font = ImageFont.truetype("Lato-Bold.ttf", 25)
    for i, (label, pos, neg) in enumerate(palettes):
        code = "ABCDEF"[i]
        meshes = []
        for p, n, ids, color in scene.surfaces:
            # Default yellow (+) and cyan (-) identify the original sign.
            rgb = pos if color[0] else neg
            meshes.append((p, n, ids, tuple(c/255 for c in bytes.fromhex(rgb))))
        im = render(replace(scene, surfaces=meshes), out/f"{name}-{code}.png",
                    size=(w,h), view="side" if slab else "top",
                    rotate=(8,0,0) if slab else (32,10,0), cell=False, axes=False,
                    opacity=.42 if slab else .43, ss=2)
        x,y = i%3*(w+2),i//3*(h+60)
        pen.text((x+20,y+29),f"{code}    {label}",anchor="lm",font=font,fill="#213753")
        for j, rgb in enumerate([pos,neg][:len(meshes)]):
            cx = x+w-90+j*54
            pen.ellipse((cx-16,y+13,cx+16,y+45),fill="#"+rgb)
            pen.text((cx,y+28),"+−"[j],anchor="mm",font=font,fill="#16243A")
        board.paste(im,(x+1,y+58))
    board.save(out/f"{name}.png")
    print(name,flush=True)


if __name__ == "__main__":
    grid = read_grids("difference/density.cube")["0"]
    # The QE export has 90 x 90 distinct periodic samples in the surface plane.
    grid.periodic[:] = True
    slab = grid.window((-66,-66,0),(66,66,319))
    compare("difference", load(slab,iso=.002,colors={"positive":"#ffff00","negative":"#00ffff"}), True)
    for molecule in ("water","benzene"):
        for suffix, level in (("",.02),("-homo",.05)):
            name = molecule+suffix
            compare(name,load(name+".cube",iso=level,colors={"positive":"#ffff00","negative":"#00ffff"}))
