"""Compare unit-cell and orientation styles. Pass the FeCu CONTCAR path."""
import argparse
from functools import partial
from pathlib import Path

import numpy as np
from PIL import Image, ImageColor, ImageDraw

from acoord import load, render
from acoord.appearance import View
from acoord.renderer import _basis, _rod
from lighting import font, structures

OUT = Path("cell-axes")
W, H = 928, 724
RGB = ("#DC393D", "#159354", "#255ED5")
TINT = ("#C65450", "#28966D", "#4176CF")
NAMES = ("Classic", "Dashed rear", "Origin", "Axis colors", "Slate")
INK = "#152940"


def edges(box, ppa, design):
    """Generate 3D cylinders with screen-space widths in output pixels."""
    # Reciprocal vectors are normals to the fractional-coordinate faces.
    normals = np.linalg.inv(box[[4,2,1]] - box[0]).T
    facing = normals[:,2] / np.linalg.norm(normals, axis=1)
    for i,p in enumerate(box):
        for axis,bit in enumerate((4,2,1)):
            if i & bit:
                continue
            j = i | bit
            q = box[j]
            length = np.linalg.norm((q-p)[:2]) * ppa
            if length < .01:
                continue
            rear = all((1 if i & mask else -1) * facing[k] < -1e-7
                       for k,mask in enumerate((4,2,1)) if k != axis)
            if design == 0:
                color, width = "#14191F", 2.15
            elif design == 1:
                color, width = ("#919EAE", 1.5) if rear else ("#4F5966", 1.7)
            elif design == 2:
                # Coincident front and back edges share the origin color in axial views.
                origin = np.linalg.norm((p-box[0])[:2])*ppa < .01
                color, width = (TINT[axis], 2.9) if origin else ("#8594A8", 1.45)
            elif design == 4:
                color, width = ("#94A3B8", 1.5) if rear else ("#526579", 1.8)
            else:
                color, width = TINT[axis], 2.1
            rgb = np.array(ImageColor.getrgb(color))/255
            if design == 3 and rear:
                rgb = .58*rgb + .42
            r = width/(2*ppa)
            if design in (1, 4) and rear:
                count = max(1, round(length/15))
                for k in range(count):
                    yield _rod(p+(q-p)*(k/count), p+(q-p)*((k+.58)/count), r, rgb)
            else:
                yield _rod(p,q,r,rgb)


def nodes(box, ppa, diameter=6):
    """Small, flat-color markers with a constant screen diameter in pixels."""
    rgb = np.array(ImageColor.getrgb("#526579"))/255
    basis = (np.eye(3) * (diameter / (2 * ppa))).ravel()
    return [np.concatenate([p, basis, rgb]) for p in box]


def compass(cell, angle, design, large=False):
    """Project unit lattice vectors with the same rotation as the 3D scene."""
    basis = cell @ _basis(cell, "top") @ View(rotate=angle).matrix()
    basis /= np.linalg.norm(basis,axis=1,keepdims=True)
    basis[:,1] *= -1
    ss = 4
    im = Image.new("RGB",(ss*190,ss*200),"white")
    pen = ImageDraw.Draw(im)
    center = np.array([88.,105.])
    def point(p):
        return tuple(np.rint(ss*p).astype(int))
    def disk(p,r,color):
        pen.ellipse([point(p-r),point(p+r)],fill=color)
    along = None
    labels = []
    for k in np.argsort(basis[:,2]):
        v = basis[k,:2]
        color = (RGB if design == 0 else TINT)[k]
        if design == 1:
            color = "#42546B"
        length = np.linalg.norm(v)
        if length < .12:
            along = color,basis[k,2]
            labels.append((center+[-18,17],k,color))
            continue
        u = v/length
        side = np.array([-u[1],u[0]])
        tip = center+74*v
        label = tip+u*17
        if design == 2:
            pen.line([point(center),point(tip)],color,ss*4)
            disk(tip,6,color)
        else:
            arrow = min(16 if design==0 else 11, length*40)
            foot = tip-arrow*u
            wing = side*arrow*.41
            pen.line([point(center),point(foot if design!=1 else tip)],color,
                     int(ss*(5 if design==0 else 2.5)))
            triangle = [point(foot+wing),point(tip),point(foot-wing)]
            if design == 1:
                pen.line(triangle,color,ss*2,joint="curve")
            else:
                pen.polygon(triangle,fill=color)
        labels.append((label,k,color))
    disk(center,4,"#35495E" if design == 4 else INK)
    if along:
        color,z = along
        disk(center,8,color)
        disk(center,5,"white")
        if z>0:
            disk(center,2.6,color)
        else:
            for dy in (3,-3):
                pen.line([point(center+[-3,dy]),point(center+[3,-dy])],color,ss*2)
    for pos,k,color in labels:
        pen.text(point(pos),"abc"[k],font=font(26*ss,"BoldItalic" if design == 4 else "Bold"),anchor="mm",fill=INK if design==0 else color)
    if large:
        return im
    return im.resize((190,200),Image.Resampling.LANCZOS)


def compare(key,title,original,style,angle,designs=range(4),out=OUT):
    scene = original.with_preset("acoord")
    board = Image.new("RGB",(2*W,90+2*(H+72)),"white")
    pen = ImageDraw.Draw(board)
    pen.text((30,44),title,font=font(42),anchor="lm",fill=INK)
    pen.text((2*W-30,44),f"ACoord    /    E2     •     {style}     /     Cell & axes",
             font=font(28),anchor="rm",fill="#53647C")
    for slot,i in enumerate(designs):
        name = NAMES[i]
        code = "ABCDE"[i]
        x,y = slot%2*W,90+slot//2*(H+72)
        pen.rectangle((x,y,x+W-1,y+71),fill="#DBEBFF" if i == 4 else "#EDF3FA")
        pen.text((x+28,y+36),code,font=font(36),anchor="lm",fill="#215CC6")
        pen.text((x+94,y+36),name,font=font(31),anchor="lm",fill=INK)
        panel = Image.new("RGB",(W,H),"white")
        frame = render(scene,size=(W-166,H),rotate=angle,style=style,cell=True,ss=3,
                       _cell_edges=partial(edges,design=i), _cell_nodes=nodes if i == 4 else None)
        panel.paste(frame,(166,0))
        panel.paste(compass(scene.cell,angle,i),(0,H-200))
        panel.save(out/"frames"/f"{key}-{code}.png")
        board.paste(panel,(x,y+72))
    pen.line((W,90,W,board.height),fill="#D5DFEC",width=2)
    board.save(out/f"{key}.png")
    print(key,flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("contcar")
    parser.add_argument("--slate", action="store_true", help="Compare B, C, D and E")
    args = parser.parse_args()
    designs = range(1,5) if args.slate else range(4)
    dest = Path("cell-slate") if args.slate else OUT
    (dest/"frames").mkdir(parents=True,exist_ok=True)
    gallery = Image.new("RGB",(4*380, 2*400+70),"white")
    draw = ImageDraw.Draw(gallery)
    for i,design in enumerate(designs):
        draw.text((i*380+190,38), "ABCDE"[design]+"    "+NAMES[design], font=font(28),anchor="mm",fill=INK)
    for model in structures(args.contcar):
        key, _, scene, _, angle = model
        if key in ("05-rutile","02-fecu"):
            y = 70 if key == "05-rutile" else 470
            for i,design in enumerate(designs):
                glyph = compass(scene.cell,angle,design,True).resize((380,400),Image.Resampling.LANCZOS)
                gallery.paste(glyph,(380*i,y))
        compare(*model,designs=designs,out=dest)
    for x in (380,760,1140):
        draw.line((x,0,x,870),"#DAE4EF",2)
    for y in (70,470):
        draw.line((0,y,1520,y),"#DAE4EF",2)
    compare("07-cumof", "Cu-MOF", load(Path(__file__).with_name("cumof.cif")), "ball-stick", (0, 0, 0), designs, dest)
    gallery.save(dest/"axes.png")
