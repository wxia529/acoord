import argparse
import json
from pathlib import Path

import moderngl
import numpy as np

from . import Camera, Style, load, load_figure, render, render_frames, render_video
from ._export import DEFAULT_DPI, IMAGE_SUFFIXES, validate_dpi
from ._metadata import ARRAY_UNITS, array_paths
from ._paths import check_paths, input_paths
from .appearance import View
from .backend import BACKENDS, doctor
from .presets import DEFAULT_PRESET, list_presets

_PHASE_INPUTS = ("phase", "imag", "imag_channel", "kpoint")


def _outputs(a):
    """Check all requested files before opening the first input or destination."""
    if hasattr(a, "frame_format") and not a.frames:
        raise ValueError("--frame-format requires --frames")
    if hasattr(a, "dpi"):
        if a.video or not (a.output or a.frames or a.save_scene or a.save_metadata):
            raise ValueError("--dpi requires -o, --frames, --save-scene or --save-metadata")
        try:
            validate_dpi(a.dpi)
        except ValueError as exc:
            raise ValueError(f"--dpi: {exc}") from exc
    arrays = {
        key: path
        for key, path in (("atom_id_map", a.atom_id_map), ("depth_map", a.depth_map))
        if path
    }
    for name, path in a.save_array or ():
        if name in arrays:
            raise ValueError(f"Duplicate array output: {name}")
        arrays[name] = path
    arrays = array_paths(arrays)
    if a.max_map_bytes is not None:
        if a.max_map_bytes < 0:
            raise ValueError("--max-map-bytes must be nonnegative")
        if not arrays.keys() & {"atom_id_map", "depth_map", "visible_mask"}:
            raise ValueError("--max-map-bytes requires an atom ID, visibility or depth map")
    if (arrays or a.save_metadata) and (
        not (a.output or a.save_metadata)
        or a.convert
        or a.average
        or a.volume
        or a.miller
        or a.frames
        or a.video
    ):
        raise ValueError(
            "--save-array, --atom-id-map and --depth-map require a single structure "
            "or isosurface with -o or --save-metadata"
        )
    inputs = (
        a.config,
        a.load_camera,
        *input_paths(a.input, a.format),
        *input_paths(a.add),
        *input_paths(a.subtract),
        *input_paths(getattr(a, "potential", None)),
        *input_paths(getattr(a, "imag", None)),
    )
    outputs = (
        (a.output, IMAGE_SUFFIXES),
        (a.save_scene, (".json",)),
        (a.save_camera, (".json",)),
        (a.save_metadata, (".json",)),
        (a.csv, (".csv",)),
        (a.convert, (".cube", ".dx", ".xsf", ".h5", ".hdf5")),
        (a.video, (".gif", ".mp4")),
        *((path, (".npy",)) for path in arrays.values()),
    )
    check_paths(inputs, (path for path, _ in outputs))
    for path, suffixes in outputs:
        if path and path.suffix.lower() not in suffixes:
            raise ValueError(f"Choose a {', '.join(suffixes)} output for {path}")
    if a.frames and a.frames.exists() and not a.frames.is_dir():
        raise ValueError("--frames requires an output directory")
    return arrays


def _grid_options(a):
    """Reject options that would be lost on the grid-only early return."""
    if a.volume and a.miller:
        raise ValueError("Choose --volume or --miller")
    if (a.miller or a.volume) and not a.output:
        raise ValueError("Specify -o for --miller or --volume")
    if a.output and not (a.miller or a.volume):
        raise ValueError("Use -o with --miller or --volume in grid export mode")
    if a.average and not a.csv:
        raise ValueError("--average requires --csv")
    allowed = {
        "input",
        "format",
        "channel",
        "dataset",
        "add",
        "subtract",
        "resample",
        "convert",
        "average",
        "window",
        "csv",
        "miller",
        "volume",
        "output",
        "dpi",
    }
    if a.volume:
        allowed.update(("size", "opacity", "limit", "view"))
        if "size" in vars(a) and min(a.size) <= 0:
            raise ValueError("--size must be positive")
    if a.miller:
        allowed.update(("offset", "levels"))
        if not any(a.miller) or (a.offset is not None and not np.isfinite(a.offset)):
            raise ValueError("--miller needs nonzero indices and a finite --offset")
        if a.levels and (not np.isfinite(a.levels).all() or np.any(np.diff(a.levels) <= 0)):
            raise ValueError("Slice --levels must be finite and strictly increasing")
    for key, value in vars(a).items():
        if key in allowed or value is None:
            continue
        if key in ("list_presets", "list_atoms", "add_image", "rules") and not value:
            continue
        option = "set" if key == "rules" else key.replace("_", "-")
        if value is False:
            option = f"no-{option}"
        raise ValueError(f"--{option} does not apply to this grid operation")


def _scene_options(a):
    """Validate camera and surface arguments before loading a scene or trajectory."""
    if (a.load_camera or a.save_camera or a.pixels_per_angstrom is not None) and not (
        a.output or a.save_metadata or a.frames or a.video
    ):
        raise ValueError("Camera options require -o, --save-metadata, --frames or --video")
    if a.load_camera and (a.camera or a.pixels_per_angstrom is not None):
        raise ValueError("--load-camera already specifies the projection")
    if a.load_camera and vars(a).keys() & View.PROJECTION_KEYS:
        raise ValueError("--load-camera already specifies size and orientation")
    if getattr(a, "transparent", False) and not (
        a.output or a.frames or a.save_scene or a.save_metadata
    ):
        raise ValueError("--transparent requires -o, --frames, --save-scene or --save-metadata")
    View(**{k: v for k, v in vars(a).items() if k in View.__dataclass_fields__})
    if a.config and a.preset:
        raise ValueError("Use --config without --preset")
    if hasattr(a, "iso") and a.levels:
        raise ValueError("Choose --iso or --levels")
    if hasattr(a, "phase"):
        if not hasattr(a, "iso") and not a.levels:
            raise ValueError("--phase requires an amplitude threshold via --iso or --levels")
        for key in ("potential", "unit", "limit", "sign", "colors", "add", "subtract"):
            if getattr(a, key, None) is not None:
                raise ValueError(f"--{key} cannot be combined with --phase")
    elif any(hasattr(a, key) for key in _PHASE_INPUTS):
        raise ValueError("--imag, --imag-channel and --kpoint require --phase")
    if (
        not hasattr(a, "iso")
        and not a.levels
        and vars(a).keys() & {"potential", "unit", "limit", "sign", "colors"}
    ):
        raise ValueError(
            "--potential, --unit, --limit, --sign and --colors require --iso or --levels"
        )
    if hasattr(a, "potential") and hasattr(a, "colors"):
        raise ValueError("Choose --potential or --colors")
    if hasattr(a, "limit") and not hasattr(a, "potential"):
        raise ValueError("--limit requires --potential for isosurfaces")


def main():
    p = argparse.ArgumentParser(
        description="Render a molecule, crystal, density or JSON scene. Run acoord doctor to test OpenGL."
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
    p.add_argument(
        "--config", type=Path, help="ACoord appearance or legacy VESTA .acoord-style.json"
    )
    p.add_argument("-o", "--output", type=Path, help="Image output (.png, .tif, .tiff, .pdf)")
    p.add_argument("--save-scene", type=Path, help="Write a standalone JSON scene")
    p.add_argument("--save-camera", type=Path, help="Write the final single-image camera as JSON")
    p.add_argument(
        "--save-metadata", type=Path, help="Write compact render metadata JSON, with or without -o"
    )
    p.add_argument(
        "--save-array",
        action="append",
        nargs=2,
        metavar=("NAME", "FILE.npy"),
        help=f"Save a result array (repeatable). Choices: {', '.join(ARRAY_UNITS)}",
    )
    p.add_argument(
        "--atom-id-map",
        type=Path,
        help="Save display indices as a 2D int32 .npy array (-1 for no atom)",
    )
    p.add_argument(
        "--depth-map",
        type=Path,
        help="Save nearest opaque surface depth as a 2D float32 .npy array "
        "(Å, positive away from the viewer, +inf for background)",
    )
    p.add_argument(
        "--max-map-bytes",
        type=int,
        help="Limit the combined bytes of the requested maps (4 bytes per output pixel per map)",
    )
    p.add_argument("--load-camera", type=Path, help="Lock to an exported camera JSON")
    p.add_argument(
        "--pixels-per-angstrom", type=float, help="Pixel scale at the camera center plane"
    )
    p.add_argument("--id-key", help="ASE array containing stable atom IDs")
    sequence = p.add_argument_group("trajectory")
    destination = sequence.add_mutually_exclusive_group()
    destination.add_argument("--frames", type=Path, help="Write numbered images in this directory")
    destination.add_argument("--video", type=Path, help="Write a looping GIF or an H.264 MP4")
    sequence.add_argument(
        "--frame-format",
        type=str.lower,
        choices=tuple(suffix[1:] for suffix in IMAGE_SUFFIXES),
        default=argparse.SUPPRESS,
        help="Image format for --frames (default png)",
    )
    sequence.add_argument("--fps", type=float, help="Video playback rate (default 12 fps)")
    sequence.add_argument("--ffmpeg", help="Path to FFmpeg with libx264 for MP4")
    sequence.add_argument("--start", type=int)
    sequence.add_argument("--stop", type=int, help="Exclusive end frame")
    sequence.add_argument("--step", type=int)
    sequence.add_argument("--coordinates", choices=["wrapped", "input", "unwrap"])
    sequence.add_argument("--camera", choices=["locked", "first", "shared", "independent"])
    p.add_argument(
        "--list-atoms",
        action="store_true",
        help="List sites and images with fractional (full lattice) or Cartesian coordinates",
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
        help="Structure and isosurface OpenGL backend (default: auto)",
    )
    source = p.add_argument_group("structure input", argument_default=argparse.SUPPRESS)
    source.add_argument("--boundary", choices=["complete", "closed", "cell"])
    source.add_argument("--iso", type=float, help="Density magnitude or |ψ| threshold with --phase")
    source.add_argument(
        "--phase", action="store_true",
        help="Color |ψ| by phase (E3, default opacity 0.75). Use --iso or --levels in input units",
    )
    source.add_argument("--imag", type=Path, help="Imaginary grid file for --phase (input is real)")
    source.add_argument(
        "--imag-channel", help="Imaginary channel in the input or --imag file for --phase"
    )
    source.add_argument(
        "--kpoint", nargs=3, type=float, metavar=("KA", "KB", "KC"),
        help="Fractional reciprocal coordinates of a full Bloch wave for --phase (default Γ)",
    )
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
    p.add_argument("--window", type=int)
    p.add_argument("--csv", type=Path)
    p.add_argument("--resample", nargs=3, type=int)
    p.add_argument("--miller", nargs=3, type=int)
    p.add_argument("--offset", type=float)
    p.add_argument("--levels", nargs="+", type=float)
    display = p.add_argument_group("view overrides", argument_default=argparse.SUPPRESS)
    display.add_argument("--style", choices=["ball-stick", "spacefill"])
    display.add_argument(
        "--projection", choices=["orthographic", "perspective"], help="Default: orthographic"
    )
    display.add_argument(
        "--fov", type=float, help="Vertical field of view in degrees for perspective (default 45)"
    )
    orientation = display.add_mutually_exclusive_group()
    orientation.add_argument("--view", choices=["top", "side", "end"])
    orientation.add_argument(
        "--direction",
        type=float,
        nargs=3,
        metavar=("U", "V", "W"),
        help="View from a direct lattice direction (Cartesian for molecules)",
    )
    orientation.add_argument(
        "--normal",
        type=float,
        nargs=3,
        metavar=("H", "K", "L"),
        help="View along a Miller normal, or perpendicular to a sheet (e.g. 0 0 1 for ab)",
    )
    display.add_argument(
        "--up",
        type=float,
        nargs=3,
        metavar=("U", "V", "W"),
        help="Project a direct direction up the screen before --rotate (Cartesian for molecules)",
    )
    display.add_argument(
        "--rotate",
        type=float,
        nargs=3,
        metavar=("X", "Y", "Z"),
        help="Right-handed screen rotations in degrees",
    )
    display.add_argument("--size", type=int, nargs=2, metavar=("WIDTH", "HEIGHT"))
    display.add_argument(
        "--dpi",
        type=float,
        help=f"Print resolution for images and saved scenes (default {DEFAULT_DPI:g} for structures)",
    )
    display.add_argument("--ss", type=int, help="Supersampling per axis")
    display.add_argument(
        "--axes",
        action=argparse.BooleanOptionalAction,
        help="Show or hide lattice axes independently of the cell",
    )
    display.add_argument("--cell", action=argparse.BooleanOptionalAction)
    display.add_argument(
        "--transparent",
        action=argparse.BooleanOptionalAction,
        help="Use a transparent background for structure and isosurface images",
    )
    display.add_argument("--mode", choices=["front", "back"])
    display.add_argument("--opacity", type=float)
    a = p.parse_args()
    if a.input == Path("doctor") and not a.input.exists():
        raise SystemExit(doctor(a.backend or "auto"))
    if a.list_presets:
        for name in list_presets():
            print(name + (" (default)" if name == DEFAULT_PRESET else ""))
        return
    if a.input is None:
        p.error("Specify an input file")
    trajectory = a.frames or a.video
    if not trajectory and any(
        v is not None for v in (a.start, a.stop, a.step, a.coordinates, a.camera)
    ):
        p.error("Trajectory options require --frames or --video")
    if a.fps is not None and not a.video:
        p.error("--fps requires --video")
    if a.ffmpeg is not None and (not a.video or a.video.suffix.lower() != ".mp4"):
        p.error("--ffmpeg requires --video with an .mp4 output")
    if (a.csv or a.window is not None) and not a.average:
        p.error("--csv and --window require --average")
    if a.offset is not None and not a.miller:
        p.error("--offset requires --miller")
    try:
        arrays = _outputs(a)
    except (OSError, RuntimeError, ValueError) as exc:
        p.error(str(exc))
    if trajectory and (
        a.output
        or a.list_atoms
        or a.add_image
        or a.rules
        or a.save_scene
        or a.save_camera
        or a.convert
        or a.subtract
        or a.add
        or a.volume
        or a.average
        or a.resample
        or a.miller
        or a.dataset
        or a.format
        or a.levels
        or any(
            k in vars(a)
            for k in ("iso", "unit", "channel", "potential", "limit", "sign", "colors", *_PHASE_INPUTS)
        )
    ):
        p.error(
            "Use --frames or --video separately from single-image, atom editing and grid operations"
        )
    grid_only = a.convert or a.miller or a.average or a.volume
    try:
        if grid_only:
            _grid_options(a)
        else:
            _scene_options(a)
    except ValueError as exc:
        p.error(str(exc))

    def supplied(keys):
        return {key: vars(a)[key] for key in keys if key in vars(a)}

    processed = None
    if a.subtract or a.add or a.resample or grid_only:
        from .grid_io import channel, load_field, read_grids, write_grid

        try:
            if not grid_only and not hasattr(a, "iso") and not a.levels:
                p.error("Choose --convert, --iso, --levels, --miller, --volume or --average")
            field = load_field(
                a.input, key=getattr(a, "channel", None), format=a.format, dataset=a.dataset,
                **supplied(("imag", "imag_channel")),
            )
            if a.subtract or a.add:
                field = field.combine(
                    channel(read_grids(a.subtract or a.add), getattr(a, "channel", None)),
                    factor=1.0 if a.add else -1.0,
                )
            if a.resample:
                field = field.resample(a.resample, **supplied(("kpoint",)))
            if a.average:
                curves = field.averages("abc".index(a.average), 1 if a.window is None else a.window)
            if a.volume:
                field.render_volume(
                    a.output, **supplied(("size", "opacity", "limit", "view", "dpi"))
                )
            if a.average:
                np.savetxt(
                    a.csv,
                    np.column_stack(curves),
                    delimiter=",",
                    header="distance_angstrom,planar,macroscopic",
                    comments="",
                )
            if a.convert:
                write_grid(a.convert, field)
            if a.miller:
                field.plot_slice(
                    a.output, a.miller, a.offset or 0.0, levels=a.levels, **supplied(("dpi",))
                )
            if grid_only:
                return
            processed = field
        except (OSError, ValueError, ImportError, StopIteration, KeyError) as exc:
            p.error(f"Grid processing failed: {exc}")
    if not (a.output or a.save_metadata or a.save_scene or a.list_atoms or trajectory):
        p.error("Specify -o, --save-metadata, --save-scene, --frames, --video or --list-atoms")

    try:
        camera = None
        if a.load_camera:
            camera = Camera(**json.loads(a.load_camera.read_text(encoding="utf8")))
        if trajectory:
            options = supplied((*View.__dataclass_fields__, "boundary", "repeat", "frame_format"))
            if a.config:
                options["appearance"] = Style.load(a.config)
            if a.pixels_per_angstrom is not None:
                options["pixels_per_angstrom"] = a.pixels_per_angstrom
            if a.fps is not None:
                options["fps"] = a.fps
            if a.ffmpeg is not None:
                options["ffmpeg"] = a.ffmpeg
            export = render_video if a.video else render_frames
            count = export(
                a.input,
                trajectory,
                start=a.start if a.start is not None else 0,
                stop=a.stop,
                step=a.step if a.step is not None else 1,
                coordinates=a.coordinates or "wrapped",
                camera=camera
                or a.camera
                or ("independent" if a.pixels_per_angstrom is not None else "locked"),
                id_key=a.id_key,
                backend=a.backend or "auto",
                preset=a.preset,
                **options,
            )
            print(f"Saved {count} frames in {trajectory}")
            return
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
                *_PHASE_INPUTS,
            )
        )
        if a.format:
            inputs["format"] = a.format
        if a.dataset:
            inputs["dataset"] = a.dataset
        if processed is not None:
            for key in ("format", "channel", "dataset", "imag", "imag_channel"):
                inputs.pop(key, None)  # The processed grid already has one decoded channel.
        if a.id_key:
            inputs["id_key"] = a.id_key
        if a.levels:
            inputs["iso"] = a.levels
        if inputs and a.input.suffix.lower() == ".json":
            p.error("Use the original structure to change input parameters")
        if a.config:
            scene = load_figure(processed if processed is not None else a.input, a.config, **inputs)
        else:
            scene = load(processed if processed is not None else a.input, preset=a.preset, **inputs)
        settings = supplied(View.__dataclass_fields__)
        if camera is not None:
            settings.setdefault("axes", camera.axes)
        scene.configure(**settings)
        for site, *image in a.add_image:
            scene.add_image(site, image)
        for rule in a.rules:
            if not isinstance(rule, dict):
                raise TypeError("--set requires a JSON object")
            scene.style(**rule)
        if a.list_atoms:
            fractional = scene.cell_rank == 3 and not scene.molecular
            print(
                "index site element",
                "a b c" if fractional else "x_A y_A z_A",
                "image_a image_b image_c",
            )
            for i, (site, e, f, image) in enumerate(
                zip(
                    scene.site_ids,
                    scene.symbols,
                    scene.positions @ np.linalg.inv(scene.cell) if fractional else scene.positions,
                    scene.images,
                )
            ):
                print(i, site, e, *f.round(7), *image)
        if a.output or a.save_metadata:
            if "source_ids" in arrays and scene.symbols and scene.source_ids is None:
                raise ValueError("Source identity is unavailable for this scene")
            result = render(
                scene,
                a.output,
                backend=a.backend or "auto",
                camera=camera,
                save_scene=a.save_scene,
                pixels_per_angstrom=a.pixels_per_angstrom,
                return_result=bool(a.save_camera or a.save_metadata or arrays),
                atom_id_map="atom_id_map" in arrays or "visible_mask" in arrays,
                depth_map="depth_map" in arrays,
                max_map_bytes=a.max_map_bytes,
                **({"axes": scene.view.axes} if camera is not None else {}),
            )
            if a.save_metadata:
                result.save_metadata(a.save_metadata, arrays=arrays)
            else:
                for key, path in arrays.items():
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with path.open("wb") as stream:
                        np.save(stream, getattr(result, key), allow_pickle=False)
            if a.save_camera:
                a.save_camera.parent.mkdir(parents=True, exist_ok=True)
                a.save_camera.write_text(
                    json.dumps(result.camera.to_dict(), indent=2) + "\n", encoding="utf8"
                )
        elif a.save_scene:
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
