"""Run with Python ACoord and the FeCu CONTCAR path as the first argument."""
import json
import sys
from dataclasses import replace
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.data import chemical_symbols
from ase.build import molecule, mx2
from ase.spacegroup import crystal
from PIL import Image, ImageDraw, ImageFont

from acoord import load, render
from acoord.presets import get_preset

OUT = Path("phase8a")
OUT.mkdir(exist_ok=True)
CORE = "H C N O B S P Si F Cl Br I".split()
METALS = "Ti V Cr Mn Fe Co Ni Cu Zn Ag Pt Au".split()
NAMES = ["VESTA", "Jmol", "A   Scientific", "B   Nature", "C   Mineral"]
PRESETS = ["vesta", "jmol", "scientific", "nature", "mineral"]
ELEMENTS = chemical_symbols[1:]
palettes = [dict(zip(ELEMENTS, get_preset(name).elements(ELEMENTS)[1])) for name in PRESETS]


def hexcode(rgb):
    return "#" + bytes(np.rint(rgb * 255).astype("uint8")).hex().upper()


(OUT / "colors.json").write_text(json.dumps({
    name: {e: hexcode(c) for e, c in palette.items()}
    for name, palette in zip(NAMES, palettes)
}, indent=2))


def draw_scene(scene, row, width, height, bg="#FFFFFF", **opts):
    colors = np.array([palettes[row][e] for e in scene.symbols])
    return render(replace(scene, colors=colors), size=(width, height), cell=False,
                  background=bg, ss=3, **opts)


def spheres(elements, columns):
    rows = len(elements) // columns
    xyz = [(i % columns + .5, rows - i // columns - .5, 1) for i in range(len(elements))]
    scene = load(Atoms(elements, positions=np.array(xyz)*6,
                       cell=[6*columns, 6*rows, 12], pbc=True), boundary="cell")
    return scene.style(radius=2.02, style="spacefill")


INK, MUTED, BLUE = "#152841", "#51637B", "#235CD2"


def label(x, y, value, size=23, color=INK, bold=True, anchor="mm"):
    x, y, size = x*scale, y*scale, size*scale
    weight = "Bold" if bold else "Regular"
    font = ImageFont.truetype(f"/usr/share/fonts/truetype/lato/Lato-{weight}.ttf", size)
    pen.text((x,y), value, font=font, fill=color, anchor=anchor)


def sheet(num, title, detail, w, h):
    global board, pen, scale
    scale = 2 if num == "03" else 1
    board = Image.new("RGB", (w*scale, h*scale), "white")
    pen = ImageDraw.Draw(board)
    label(32, 36, "ACoord    /    8A     +     " + num + "   /   04", 19, BLUE, anchor="lm")
    label(32, 85, title, 40, anchor="lm")
    label(w-32, 86, detail, 21, MUTED, False, "rm")
    pen.rectangle((0,120*scale,w*scale,182*scale), fill="#EDF3FB")


def row_header(i, y, h):
    pen.line((24*scale,y*scale,board.width-24*scale,y*scale), "#DAE4EF", 2)
    label(29, y+h//2-11, NAMES[i], 24, BLUE if i>=2 else INK, anchor="lm")
    label(29, y+h//2+20, "REFERENCE" if i<2 else "ACoord", 16, MUTED, anchor="lm")


def elements_chart(num, title, elements):
    scene = spheres(elements, 12)
    sheet(num, title, "Equal radii    /    Shared lighting    /    Base RGB", 1680, 1004)
    for i, e in enumerate(elements):
        label(270+120*i,151,e,26)
    for i in range(5):
        y = 182+i*162
        row_header(i,y,162)
        board.paste(draw_scene(scene,i,1440,118,pixels_per_angstrom=20), (210,y+3))
        for k,e in enumerate(elements):
            label(270+120*k,y+132,hexcode(palettes[i][e]),18,MUTED,False)
    board.save(OUT / f"{num}.png")


def structures():
    benzene = molecule("C6H6")
    benzene.center(vacuum=4)
    benzene.pbc = True
    sulfide = mx2("MoS2", size=(3,3,1), vacuum=6)
    sulfide.pbc = True  # Periodic slab with vacuum on both sides.
    rutile = crystal(["Ti","O"], [(0,0,0),(.305,.305,0)], spacegroup=136,
                     cellpar=[4.594,4.594,2.959,90,90,90]).repeat((1,1,2))
    models = [benzene, sulfide, rutile, Path(__file__).with_name("1527821.cif"), sys.argv[1]]
    sheet("03", "Structure comparison", "Fixed geometry, camera and radii within each column", 1760, 1704)
    for i in range(5):
        row_header(i,182+302*i,302)
    for j,(source,name,angle) in enumerate(zip(models, ["Benzene","MoS₂","TiO₂","YVO₄","FeCu"],
            [(0,0,0),(44,0,0),(23,-18,10),(12,-14,0),(0,0,0)])):
        scene = load(source, preset="vesta")
        x = 205+j*308
        label(x+152,151,name,26)
        for i in range(5):
            board.paste(draw_scene(scene,i,304*scale,294*scale,rotate=angle), (x*scale,(186+302*i)*scale))
    board.save(OUT / "03.png")


def backgrounds():
    scene = spheres("H C N O Fe Co Ni Cu".split(),4)
    sheet("04", "Background contrast", "Top: H  C  N  O      /      Bottom: Fe  Co  Ni  Cu", 1760, 1046)
    for i,name in enumerate(NAMES):
        label(355+i*308,151,name,24,INK if i<2 else BLUE)
    for j,bg in enumerate(["#FFFFFF","#DFE4E9","#343B47","#000000"]):
        y = 182+j*216
        pen.rectangle((0,y,1760,y+215), bg)
        color = INK if j<2 else "#FFFFFF"
        label(30,y+90,["White","Light gray","Dark gray","Black"][j],24,color,anchor="lm")
        label(30,y+124,bg,19,color,False,"lm")
        for i in range(5):
            board.paste(draw_scene(scene,i,272,136,bg,pixels_per_angstrom=68/6),
                        (219+i*308,y+40))
    board.save(OUT / "04.png")


def periodic_table(index):
    global board, pen, scale
    scale = 1
    board = Image.new("RGB", (1992, 1390), "white")
    pen = ImageDraw.Draw(board)
    label(30, 46, "ACoord   /   " + NAMES[index], 36, anchor="lm")
    label(1960, 46, "118 elements     /     Base RGB     /     Equal display radii", 22, MUTED, False, "rm")
    layout = []
    for period, (start, end) in enumerate([(1,2),(3,10),(11,18),(19,36),(37,54),(55,86),(87,118)]):
        for z in range(start,end+1):
            if start >= 55 and 2 <= z-start <= 16:
                layout.append((z, z-start+1, period+2))
            else:
                layout.append((z, z-start if z-start<2 else 17+z-end, period))
    for col in range(18):
        label(78+108*col, 100, str(col+1), 17, MUTED)
    for r in [5,6,7,8]:
        label(294, 185+r*138+(22 if r>=7 else 0), "57–71" if r%2 else "89–103", 20, BLUE)
    # Render compact rows, then place each sphere at its periodic-table position.
    # Keep the framebuffer within typical OpenGL limits.
    for offset in range(0,118,10):
        symbols = ELEMENTS[offset:offset+10]
        strip = draw_scene(spheres(symbols,len(symbols)), index, len(symbols)*108, 90,
                           pixels_per_angstrom=18)
        for i,(z,col,row) in enumerate(layout[offset:offset+10]):
            x, y = 24+108*col, 118+138*row+(22 if row>=7 else 0)
            e = chemical_symbols[z]
            board.paste(strip.crop((108*i,0,108*i+108,90)), (x,y+25))
            pen.rectangle((x,y,x+107,y+137), outline="#DFE6EF")
            label(x+8,y+16,str(z),15,MUTED,False,"lm")
            label(x+65,y+16,e,24)
            label(x+54,y+122,hexcode(palettes[index][e]),17,MUTED,False)
    board.save(OUT / (PRESETS[index]+".png"))


if __name__ == "__main__":
    for index in range(2,5):
        periodic_table(index)
    elements_chart("01","Core elements",CORE)
    elements_chart("02","Metals",METALS)
    structures()
    backgrounds()
