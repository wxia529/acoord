import argparse
import json
from pathlib import Path

import moderngl

from . import load, load_figure, render
from .appearance import View
from .presets import DEFAULT_PRESET, list_presets


def main():
    p = argparse.ArgumentParser(
        description="Render a periodic structure, density or JSON scene."
    )
    p.add_argument("input", type=Path, nargs="?")
    p.add_argument(
        "--list-presets",
        action="store_true",
        help="List built-in visual presets and exit",
    )
    p.add_argument(
        "--preset",
        choices=list_presets(),
        type=str.lower,
        help=f"Appearance for this render (default {DEFAULT_PRESET}, or saved appearance for JSON)",
    )
    p.add_argument("--config", type=Path, help="Shared VESTA .acoord-style.json")
    p.add_argument("-o", "--output", type=Path, help="PNG output")
    p.add_argument("--save-scene", type=Path, help="Write a standalone JSON scene")
    p.add_argument(
        "--list-atoms",
        action="store_true",
        help="Print display index, site and fractional coordinates",
    )
    p.add_argument(
        "--set",
        dest="rules",
        action="append",
        type=json.loads,
        default=[],
        metavar="JSON",
        help='Repeatable local rule, e.g. {"site":0,"color":"#3377cc"}',
    )
    p.add_argument("--backend", choices=["egl", "default"], default="egl")
    source = p.add_argument_group("structure input", argument_default=argparse.SUPPRESS)
    source.add_argument("--boundary", choices=["complete", "closed", "cell"])
    source.add_argument(
        "--iso", type=float, help="Magnitude of signed density contours"
    )
    source.add_argument(
        "--unit",
        choices=["bohr", "angstrom"],
        help="Density in e/bohr^3 or e/angstrom^3",
    )
    display = p.add_argument_group("view overrides", argument_default=argparse.SUPPRESS)
    display.add_argument("--style", choices=["ball-stick", "spacefill"])
    display.add_argument("--view", choices=["top", "side", "end"])
    display.add_argument(
        "--rotate",
        type=float,
        nargs=3,
        metavar=("X", "Y", "Z"),
        help="Right-handed screen rotations in degrees",
    )
    display.add_argument("--size", type=int, nargs=2, metavar=("WIDTH", "HEIGHT"))
    display.add_argument("--ss", type=int, help="Supersampling per axis")
    display.add_argument("--cell", action=argparse.BooleanOptionalAction)
    display.add_argument("--mode", choices=["front", "back"])
    display.add_argument("--opacity", type=float)
    a = p.parse_args()
    if a.list_presets:
        for name in list_presets():
            print(name + (" (default)" if name == DEFAULT_PRESET else ""))
        return
    if a.input is None:
        p.error("Specify an input file")
    if not (a.output or a.save_scene or a.list_atoms):
        p.error("Specify -o, --save-scene or --list-atoms")
    for path, suffix in [(a.output, ".png"), (a.save_scene, ".json")]:
        if path and (
            path.suffix.lower() != suffix or path.resolve() == a.input.resolve()
        ):
            p.error(f"Choose a separate {suffix} output")

    def supplied(keys):
        return {key: vars(a)[key] for key in keys if key in vars(a)}

    try:
        inputs = supplied(("iso", "unit", "boundary"))
        if inputs and a.input.suffix.lower() == ".json":
            p.error("Use the original structure to change input parameters")
        if a.config:
            if inputs or a.preset or (a.save_scene and a.config.resolve() == a.save_scene.resolve()):
                p.error("Use a separate config without input or preset overrides")
            scene = load_figure(a.input, a.config)
        else:
            scene = load(a.input, preset=a.preset, **inputs)
        scene.configure(**supplied(View.__dataclass_fields__))
        for rule in a.rules:
            if not isinstance(rule, dict):
                raise TypeError("--set requires a JSON object")
            scene.style(**rule)
        if a.list_atoms:
            import numpy as np

            print("index site element a b c")
            for i, (site, e, f) in enumerate(
                zip(
                    scene.site_ids,
                    scene.symbols,
                    scene.positions @ np.linalg.inv(scene.cell),
                )
            ):
                print(i, site, e, *f.round(7))
        if a.output:
            render(scene, a.output, backend=a.backend)
        if a.save_scene:
            scene.save(a.save_scene)
    except (OSError, TypeError, ValueError, RuntimeError, moderngl.Error) as exc:
        p.error(str(exc))
    print(
        f"cell/bounded/display {scene.counts} | bonds {len(scene.bonds)} | surfaces {len(scene.surfaces)} | preset {scene.preset}"
    )
