import argparse
import json
from pathlib import Path

import moderngl

from . import load, load_figure, render
from .backend import BACKENDS, doctor
from .appearance import View
from .presets import DEFAULT_PRESET, list_presets


def main():
    p = argparse.ArgumentParser(
        description="Render a periodic structure, density or JSON scene. Run acoord doctor to test OpenGL."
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
    p.add_argument("--config", type=Path, help="ACoord appearance or legacy VESTA .acoord-style.json")
    p.add_argument("-o", "--output", type=Path, help="PNG output")
    p.add_argument("--save-scene", type=Path, help="Write a standalone JSON scene")
    p.add_argument(
        "--list-atoms",
        action="store_true",
        help="Print display index, site, fractional coordinates and image translation",
    )
    p.add_argument(
        "--add-image",
        nargs=4,
        type=int,
        action="append",
        default=[],
        metavar=("SITE", "A", "B", "C"),
        help="Add one periodic image before applying --set (repeatable)",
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
    p.add_argument(
        "--backend",
        choices=BACKENDS,
        default="auto",
        help="Structure and isosurface OpenGL backend (default: auto)",
    )
    source = p.add_argument_group("structure input", argument_default=argparse.SUPPRESS)
    source.add_argument("--boundary", choices=["complete", "closed", "cell"])
    source.add_argument("--iso", type=float, help="Magnitude of signed density contours")
    source.add_argument(
        "--unit",
        choices=["bohr", "angstrom"],
        help="Density in e/bohr^3 or e/angstrom^3",
    )
    source.add_argument("--repeat", type=int, nargs=3)
    source.add_argument("--channel")
    source.add_argument("--potential", type=Path)
    source.add_argument("--limit", type=float)
    source.add_argument("--sign", choices=["both", "positive", "negative"])
    source.add_argument(
        "--colors",
        type=json.loads,
        help="JSON object with positive/negative hex colors",
    )
    p.add_argument("--convert", type=Path)
    p.add_argument("--format", help="Override grid input format")
    p.add_argument("--dataset", help="HDF5 group")
    operations = p.add_mutually_exclusive_group()
    operations.add_argument("--subtract", type=Path)
    operations.add_argument("--add", type=Path)
    p.add_argument("--volume", action="store_true")
    p.add_argument("--average", choices=["a", "b", "c"])
    p.add_argument("--window", type=int, default=1)
    p.add_argument("--csv", type=Path)
    p.add_argument("--resample", nargs=3, type=int)
    p.add_argument("--miller", nargs=3, type=int)
    p.add_argument("--offset", type=float, default=0.0)
    p.add_argument("--levels", nargs="+", type=float)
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
    display.add_argument(
        "--axes",
        action=argparse.BooleanOptionalAction,
        help="Show or hide lattice axes independently of the cell",
    )
    display.add_argument("--cell", action=argparse.BooleanOptionalAction)
    display.add_argument("--mode", choices=["front", "back"])
    display.add_argument("--opacity", type=float)
    a = p.parse_args()
    if a.input == Path("doctor") and not a.input.exists():
        raise SystemExit(doctor(a.backend))
    if a.list_presets:
        for name in list_presets():
            print(name + (" (default)" if name == DEFAULT_PRESET else ""))
        return
    if a.input is None:
        p.error("Specify an input file")
    processed = None
    if a.subtract or a.add or a.resample or a.convert or a.miller or a.average or a.volume:
        if (a.convert or a.miller or a.average or a.volume) and hasattr(a, "iso"):
            p.error("Use --iso separately from conversion, slicing, averages and volume rendering")
        from .grid_io import channel, read_grids, write_grid

        try:
            field = channel(
                read_grids(a.input, format=a.format, dataset=a.dataset),
                getattr(a, "channel", None),
            )
            if a.subtract or a.add:
                field = field.combine(
                    channel(read_grids(a.subtract or a.add), getattr(a, "channel", None)),
                    factor=1.0 if a.add else -1.0,
                )
            if a.resample:
                field = field.resample(a.resample)
            if a.volume:
                if (
                    a.miller
                    or not a.output
                    or a.output.suffix.lower() != ".png"
                    or a.output.resolve() == a.input.resolve()
                ):
                    p.error("Specify a separate PNG for volume rendering")
                field.render_volume(
                    a.output,
                    **{k: vars(a)[k] for k in ("size", "opacity", "limit", "view") if k in vars(a)},
                )
            if a.average:
                import numpy as np

                if not a.csv or a.csv.suffix.lower() != ".csv" or a.csv.resolve() == a.input.resolve():
                    p.error("Specify a separate --csv file")
                curves = field.averages("abc".index(a.average), a.window)
                np.savetxt(
                    a.csv,
                    np.column_stack(curves),
                    delimiter=",",
                    header="distance_angstrom,planar,macroscopic",
                    comments="",
                )
            if a.convert:
                if a.convert.resolve() in {p.resolve() for p in (a.input, a.add, a.subtract) if p}:
                    p.error("Choose a separate output file")
                write_grid(a.convert, field)
            if a.miller:
                if (
                    not a.output
                    or a.output.resolve() == a.input.resolve()
                    or a.output.suffix.lower() != ".png"
                ):
                    p.error("Specify a separate PNG for the slice")
                field.plot_slice(a.output, a.miller, a.offset, levels=a.levels)
            if a.convert or a.miller or a.average or a.volume:
                return
            if not hasattr(a, "iso") and not a.levels:
                p.error("Choose --convert, --iso, --levels, --miller, --volume or --average")
            processed = field
        except (OSError, ValueError, ImportError, StopIteration, KeyError) as exc:
            p.error(f"Grid processing failed: {exc}")
    if not (a.output or a.save_scene or a.list_atoms):
        p.error("Specify -o, --save-scene or --list-atoms")
    for path, suffix in [(a.output, ".png"), (a.save_scene, ".json")]:
        if path and (path.suffix.lower() != suffix or path.resolve() == a.input.resolve()):
            p.error(f"Choose a separate {suffix} output")

    def supplied(keys):
        return {key: vars(a)[key] for key in keys if key in vars(a)}

    try:
        inputs = supplied(
            (
                "iso",
                "repeat",
                "unit",
                "boundary",
                "channel",
                "potential",
                "sign",
                "limit",
                "colors",
            )
        )
        if a.format:
            inputs["format"] = a.format
        if a.dataset:
            inputs["dataset"] = a.dataset
        if a.levels and not a.miller:
            if "iso" in inputs:
                p.error("Choose --iso or --levels")
            inputs["iso"] = a.levels
        if inputs and a.input.suffix.lower() == ".json":
            p.error("Use the original structure to change input parameters")
        if a.config:
            if a.preset or (a.save_scene and a.config.resolve() == a.save_scene.resolve()):
                p.error("Use a separate config without preset overrides")
            scene = load_figure(processed if processed is not None else a.input, a.config, **inputs)
        else:
            scene = load(processed if processed is not None else a.input, preset=a.preset, **inputs)
        scene.configure(**supplied(View.__dataclass_fields__))
        for site, *image in a.add_image:
            scene.add_image(site, image)
        for rule in a.rules:
            if not isinstance(rule, dict):
                raise TypeError("--set requires a JSON object")
            scene.style(**rule)
        if a.list_atoms:
            import numpy as np

            print("index site element a b c image_a image_b image_c")
            for i, (site, e, f, image) in enumerate(
                zip(
                    scene.site_ids,
                    scene.symbols,
                    scene.positions @ np.linalg.inv(scene.cell),
                    scene.images,
                )
            ):
                print(i, site, e, *f.round(7), *image)
        if a.output:
            render(scene, a.output, backend=a.backend)
        if a.save_scene:
            scene.save(a.save_scene)
    except (
        OSError,
        TypeError,
        ValueError,
        RuntimeError,
        ImportError,
        KeyError,
        StopIteration,
        moderngl.Error,
    ) as exc:
        p.error(str(exc))
    print(
        f"cell/bounded/display {scene.counts} | bonds {len(scene.bonds)} | surfaces {len(scene.surfaces)} | preset {scene.preset}"
    )
