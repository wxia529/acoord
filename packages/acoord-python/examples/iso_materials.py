"""Run in the same data folder as iso_palettes.py. Use --opacity-study for F + M5e. Use --glass for M5 refinements with palette F. Defaults to Gold Azure. Use --palette E for red-blue or --palette F for violet-mint."""
from argparse import ArgumentParser
from pathlib import Path
from unittest.mock import patch
from functools import partial

from PIL import Image, ImageDraw, ImageFont
from acoord import load, render, read_grids, renderer

PALETTES = {
    "C": {"positive": "#F5C542", "negative": "#3488F5"},
    "E": {"positive": "#E54848", "negative": "#3478E5"},
    "F": {"positive": "#9766E8", "negative": "#22C99A"},
}
BASE = """#version 330
vec3 surfaceColor(vec3 n, vec3 tint, bool back) {
    vec3 N = normalize(n);
    if (N.z < 0.) N = -N;
    vec3 L = normalize(vec3(-.40, .50, 1.));
    float d = max(dot(N,L), 0.);
    float h = max(dot(N,normalize(L+vec3(0.,0.,1.))),0.);
    float rim = 1.-N.z;
"""
MATERIALS = [
    ("VESTA", None),
    ("Matte", "return tint * (.40 + .60*d);"),
    ("Satin", "return mix(tint*(.38+.62*d), vec3(1.), .36*pow(h,16.));"),
    ("Glossy", "return mix(tint*(.30+.70*d), vec3(1.), .92*pow(h,85.));"),
    ("Glass", """vec3 base = mix(tint,vec3(1.),.40*N.z)*(.52+.48*d);
        return mix(base, vec3(1.), .65*pow(h,55.)+.42*pow(rim,5.));"""),
    ("Scientific", """float edge = smoothstep(.02,.38,N.z);
        return clamp((tint-.5)*1.20+.5,0.,1.)*(.48+.30*edge+.22*d);"""),
]


GLASS = [
    ("Original", MATERIALS[4][1]),
    ("Crystal", """vec3 base = mix(tint,vec3(1.),.62*N.z)*(.60+.40*d);
        return mix(base, vec3(1.), .76*pow(h,90.)+.46*pow(rim,5.));"""),
    ("Soft Glass", """vec3 base = mix(tint,vec3(1.),.36*N.z)*(.61+.39*d);
        return mix(base, vec3(1.), .38*pow(h,15.)+.24*pow(rim,3.));"""),
    ("Clear Edge", """vec3 base = mix(tint,vec3(1.),.56*smoothstep(.08,.92,N.z));
        base *= (.45+.55*d)*(.72+.28*smoothstep(.0,.38,N.z));
        return mix(base, vec3(1.), .50*pow(h,45.)+.82*pow(rim,12.));"""),
    ("Rich Glass", """vec3 base = mix(tint,vec3(1.),.13*N.z)*(.53+.47*d);
        return mix(base, vec3(1.), .64*pow(h,48.)+.32*pow(rim,4.));"""),
    ("Balanced", """vec3 base = mix(tint,vec3(1.),.30*N.z)*(.58+.42*d);
        return mix(base, vec3(1.), .28*pow(h,16.)+.38*pow(h,70.)+.44*pow(rim,5.));"""),
]


def compare(name, scene, view="top", slab=False):
    w,h = 590,510
    board = Image.new("RGB", (3*(w+2), 2*(h+60)), "#ECF1F7")
    pen = ImageDraw.Draw(board)
    font = ImageFont.truetype("Lato-Bold.ttf", 25)
    levels = (.20, .30, .40, .50, .60, .75)
    variants = GLASS if glass else MATERIALS
    if opacity_study:
        variants = [(f"Opacity   {level:.2f}", GLASS[-1][1]) for level in levels]
    for i,(label,body) in enumerate(variants):
        code = "M5" + ("", "a", "b", "c", "d", "e")[i] if glass else f"M{i+1}"
        opacity = .42 if slab else .43
        if opacity_study:
            code = f"T{i+1}"
            opacity = levels[i]
        shader = renderer.SHADE
        if body:
            shader = BASE + body + "\n}\n" + shader[shader.index("in vec3 normal;"):]
        with patch.object(renderer, "_overlay", partial(renderer._overlay, shader=shader, legacy=True)):
            im = render(scene, OUT/f"{name}-{code}.png", size=(w,h), view=view,
                        rotate=(0,0,0) if slab else (32,10,0), cell=False, axes=False,
                        opacity=opacity, ss=2, mode="back")
        x,y = i%3*(w+2),i//3*(h+60)
        pen.text((x+20,y+29), f"{code}    {label}", anchor="lm", font=font, fill="#213753")
        board.paste(im,(x+1,y+58))
    board.save(OUT/f"{name}.png")
    print(name,flush=True)


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--palette", choices=PALETTES, default="C")
    parser.add_argument("--glass", action="store_true", help="Compare M5 variants with palette F")
    parser.add_argument("--opacity-study", action="store_true", help="Render T1–T6 with F and M5e")
    args = parser.parse_args()
    opacity_study = args.opacity_study
    glass = args.glass or opacity_study
    palette = "F" if glass else args.palette
    COLORS = PALETTES[palette]
    OUT = Path("materials" if palette == "E" else f"materials-{palette}")
    if glass:
        OUT = Path("opacity-F-M5e" if opacity_study else "glass-F")
    OUT.mkdir(exist_ok=True)
    grid = read_grids("difference/density.cube")["0"]
    grid.periodic[:] = True
    slab = grid.window((-66,-66,0),(66,66,319))
    scene = load(slab,iso=.002,colors=COLORS)
    for view in ("top","side"):
        compare("difference-"+view,scene,view,True)
    for molecule in ("water","benzene"):
        for suffix, level in (("",.02),("-homo",.05)):
            name = molecule+suffix
            compare(name,load(name+".cube",iso=level,colors=COLORS))
