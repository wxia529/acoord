"""Compare compass proportions with identical C+ projections."""
from pathlib import Path
from PIL import Image, ImageDraw
from acoord import render
from acoord._framing import AxisStyle, add_axes
from acoord.appearance import View
from acoord.renderer import _basis
from lighting import font, structures

out = Path("axis-sizes")
out.mkdir(exist_ok=True)
styles = {
    "A   Original": AxisStyle(),
    "B   Compact": AxisStyle(50, 19, 8, 2, 13, .025),
    "C   Balanced": AxisStyle(60, 23, 10, 2.25, 15, .035, 13),
    "D   Bold": AxisStyle(68, 28, 12, 3, 18, .045, 15),
}


def panels(model, size, variants):
    key, title, original, mode, angle = model
    scene = original.with_preset("acoord")
    rot = _basis(scene.cell, "top") @ View(rotate=angle).matrix()
    image = render(scene, size=size, rotate=angle, style=mode, axes=False, ss=3)
    for name, style in variants.items():
        frame = add_axes(image.copy(), scene.cell @ rot, (255,)*3, True, style)
        frame.save(out/f"{key}-{name[0]}-{size[0]}x{size[1]}.png")
        yield name, frame


def board(items, cols, width, height, filename):
    sheet = Image.new("RGB", (cols*width, (height+46)*((len(items)+cols-1)//cols)), "#EBF1F8")
    pen = ImageDraw.Draw(sheet)
    for i, (label, im) in enumerate(items):
        x, y = i%cols*width, i//cols*(height+46)
        pen.text((x+16,y+23), label, anchor="lm", font=font(22), fill="#264362")
        im.thumbnail((width-2,height), Image.Resampling.LANCZOS)
        sheet.paste(im,(x+(width-im.width)//2,y+46+(height-im.height)//2))
    sheet.save(out/filename)


models = list(structures())
for m in models:
    board(list(panels(m,(928,724),styles)),2,930,724,m[0]+".png")
    print(m[0],flush=True)
c = {"C": styles["C   Balanced"]}
items = []
for size in [(464,362),(928,724),(1856,1448),(1920,1080),(1080,1080),(720,1080)]:
    _, im = next(panels(models[-1],size,c))
    items.append((f"{size[0]} × {size[1]}", im))
board(items,3,466,362,"sizes.png")
details = []
for model in (models[-1], models[2], models[3]):
    for name in styles:
        frame = Image.open(out/f"{model[0]}-{name[0]}-928x724.png")
        details.append((name, frame.crop((0, 514, 280, 724))))
board(details, 4, 282, 210, "details.png")
