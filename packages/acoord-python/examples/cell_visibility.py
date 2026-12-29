"""Compare E1–E6 at identical camera and lattice scale. Pass the FeCu CONTCAR."""
import sys
from functools import partial
from pathlib import Path

from PIL import Image, ImageDraw

from acoord import load, render
from acoord._framing import cell_pass
from cell_axes import H, W, INK, compass
from lighting import font, structures

OUT = Path("cell-visibility")
MODES = (("Depth", 0.), ("X-ray", .40), ("Overlay", 1.))


def compare(key,title,original,style,angle):
    scene = original.with_preset("acoord")
    board = Image.new("RGB",(3*W,90+2*(H+72)),"white")
    pen = ImageDraw.Draw(board)
    pen.text((32,44),title,font=font(42),anchor="lm",fill=INK)
    pen.text((3*W-32,44),f"ACoord    /    Slate    •    {style}    /    Cell visibility",
             font=font(30),anchor="rm",fill="#53647C")
    glyph = compass(scene.cell,angle,4)
    for row in range(2):
        for col,(mode,alpha) in enumerate(MODES):
            code = f"E{2*col+row+1}"
            x,y = col*W,90+row*(H+72)
            pen.rectangle((x,y,x+W-1,y+71),fill="#EDF3FA" if not row else "#DEEBFA")
            pen.text((x+28,y+36),code,font=font(36),anchor="lm",fill="#215CC6")
            pen.text((x+116,y+36),mode,font=font(32),anchor="lm",fill=INK)
            pen.text((x+W-30,y+36),"4 px nodes" if row else "No nodes",
                     font=font(28),anchor="rm",fill="#485D79")
            panel = Image.new("RGB",(W,H),"white")
            frame = render(scene,size=(W-166,H),rotate=angle,style=style,cell=True,ss=3,
                           _cell_pass=partial(cell_pass,alpha=alpha,markers=bool(row)))
            panel.paste(frame,(166,0))
            panel.paste(glyph,(0,H-200))
            panel.save(OUT/"frames"/f"{key}-{code}.png")
            board.paste(panel,(x,y+72))
    for x in (W,2*W):
        pen.line((x,90,x,board.height),fill="#D5DFEC",width=2)
    board.save(OUT/f"{key}.png")
    print(key,flush=True)


if __name__ == "__main__":
    (OUT/"frames").mkdir(parents=True,exist_ok=True)
    for model in structures(sys.argv[1]):
        compare(*model)
    compare("07-cumof","Cu-MOF",load(Path(__file__).with_name("cumof.cif")),"ball-stick",(0,0,0))
