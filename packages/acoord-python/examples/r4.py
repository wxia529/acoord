"""Render both radius tables and five structure pairs. Pass the FeCu CONTCAR path."""
import csv
import sys
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.data import chemical_symbols
from PIL import Image, ImageDraw

from acoord import load, render
from acoord.appearance import View, resolve
from acoord.renderer import _basis
from lighting import font, structures

OUT = Path("acoord-r4")
STYLES = ("ball-stick", "spacefill")


def table():
    symbols = chemical_symbols[1:]
    scene = load(Atoms(symbols, positions=[(10*i+5,5,5) for i in range(118)],
                       cell=(1180,10,10), pbc=True), preset="acoord", boundary="cell")
    assert scene.symbols == symbols
    with (OUT/"radii.csv").open("w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["Z","Element","Ball_stick_A","ASE_spacefill_A"])
        for i,e in enumerate(symbols):
            writer.writerow([i+1,e,scene.radii[i],scene.spacefill_radii[i]])
    layout = []
    for row,(start,end) in enumerate([(1,2),(3,10),(11,18),(19,36),(37,54),(55,86),(87,118)]):
        for z in range(start,end+1):
            if start >= 55 and 2 <= z-start <= 16:
                layout.append((z-start+1,row+2))
            else:
                layout.append((z-start if z-start<2 else 17+z-end,row))
    for style, title, ppa in zip(STYLES, ["R4   /   Ball & stick", "ASE   /   Spacefill"], [56,16]):
        board = Image.new("RGB",(2056,1460),"white")
        pen = ImageDraw.Draw(board)
        def label(x,y,text,size,color="#162E49",anchor="mm"):
            pen.text((x,y),text,font=font(size),fill=color,anchor=anchor)
        label(24,47,"ACoord    /    "+title,40,anchor="lm")
        label(2032,47,f"Display radius (Å)     •     {ppa} px/Å     •     Jmol RGB",26,anchor="rm")
        for col in range(18):
            label(76+112*col,100,str(col+1),18,"#47607C")
        for row in (5,6,7,8):
            label(300,190+145*row+(22 if row>=7 else 0),"57–71" if row%2 else "89–103",20,"#2364B5")
        radii = resolve(scene, style)[1]
        for i,(e,(col,row)) in enumerate(zip(symbols, layout, strict=True)):
            # Isolated samples avoid any shading from adjacent elements.
            atom = load(Atoms(e, positions=[[5,5,5]], cell=[10]*3, pbc=True),
                        preset="acoord", boundary="cell")
            image = render(atom, style=style, size=(108,94), pixels_per_angstrom=ppa, cell=False, ss=2)
            pixels = np.asarray(image)
            assert pixels.min()<240 and pixels[[0,-1]].min()==pixels[:,[0,-1]].min()==255, (style,e,pixels.min(),pixels[[0,-1]].min())
            x,y = 20+112*col,118+145*row+(22 if row>=7 else 0)
            board.paste(image,(x+2,y+27))
            pen.rectangle((x,y,x+111,y+144),outline="#DAE4EF")
            label(x+7,y+15,str(i+1),15,"#5B718E","lm")
            label(x+65,y+15,e,24)
            label(x+56,y+131,f"{radii[i]:.4f}" if style=="ball-stick" else f"{radii[i]:.2f}",18)
        board.save(OUT/f"table-{style}.png")
        print(style, "118 atoms", flush=True)


def pair(key,title,source,angle):
    scene = source.with_preset("acoord")
    assert scene.bonds is source.bonds
    rot = _basis(scene.cell, "top") @ View(rotate=angle).matrix()
    xy = ((scene.positions-scene.cell.sum(axis=0)/2) @ rot)[:,:2]
    margin = np.maximum(*(resolve(scene,style)[1] for style in STYLES))
    w,h = 840,760
    ppa = float(.46*min(np.array([w,h])/(abs(xy)+margin[:,None]).max(axis=0)))
    board = Image.new("RGB",(2*w,h+144),"white")
    pen = ImageDraw.Draw(board)
    pen.text((30,41),title,font=font(38),fill="#162E49",anchor="lm")
    pen.text((2*w-30,41),f"ACoord    /    E2     •     Jmol RGB     •     {ppa:.1f} px/Å",
             font=font(26),fill="#496080",anchor="rm")
    pen.rectangle((0,82,2*w,143),fill="#EDF4FC")
    for i,style in enumerate(STYLES):
        text = ("Ball & stick    /    R4 ×1.00    •    Bond 0.085 Å",
                "Spacefill    /    ASE covalent ×1.00")[i]
        pen.text((i*w+30,112),text,font=font(29),fill="#2058AA",anchor="lm")
        frame = render(scene, OUT/"frames"/f"{key}-{style}.png",size=(w,h),ss=2,
                       style=style,rotate=angle,cell=False,pixels_per_angstrom=ppa)
        board.paste(frame,(i*w,144))
    pen.line((w,82,w,h+144),"#D7E2EF",2)
    board.save(OUT/f"{key}.png")
    print(key,flush=True)


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    for key,title,scene,_,angle in structures(sys.argv[1]):
        if key != "06-rutile":
            pair(key,title,scene,angle)
    table()
