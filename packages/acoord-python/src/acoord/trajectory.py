"""Bounded frame iteration, camera policies and image sequences."""

import warnings
from contextlib import closing, nullcontext
from functools import partial
from io import StringIO
from itertools import islice
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.io import iread, read

from ._export import IMAGE_SUFFIXES, save_image, validate_dpi
from ._paths import check_paths
from ._periodic import cell_rank, minimum_image
from .appearance import View
from .camera import Camera, FrameInfo
from .renderer import _check_maps, _render, _session
from .scene import _identities, load


def _lines(stream, n):
    lines = list(islice(stream, n))
    if len(lines) != n:
        raise ValueError("Truncated frame")
    return lines


def _text_frames(stream, xdatcar):
    """Split standard XYZ/ExtXYZ and Direct XDATCAR records before ASE decoding.

    Some ASE readers build a full index or retain all images even under iread.
    A single record also bounds memory on a two-pass camera preflight.
    """
    header = None
    line = stream.readline()
    while line:
        if not line.strip():
            line = stream.readline()
            continue
        if xdatcar:
            if not line.strip().startswith("Direct configuration"):
                header = [line, *_lines(stream, 6)]
                line = stream.readline()
            if header is None or not line.strip().startswith("Direct configuration"):
                raise ValueError("Expected a VASP 5 header and Direct configuration")
            n = sum(map(int, header[-1].split()))
            block = [*header, line]
            fmt = "vasp-xdatcar"
        else:
            n = int(line)
            block = [line, *_lines(stream, 1)]
            fmt = "extxyz"
        if n <= 0:
            raise ValueError("Expected a positive atom count")
        block.extend(_lines(stream, n))
        if not xdatcar:
            # ASE's optional VEC records follow the atom rows.
            line = stream.readline()
            while line.lstrip().startswith("VEC"):
                if len(block) >= n + 5:
                    raise ValueError("Too many VEC records")
                block.append(line)
                line = stream.readline()
        yield read(StringIO("".join(block)), format=fmt, parallel=False)
        if xdatcar:
            line = stream.readline()


def _read(source):
    if isinstance(source, (str, Path)):
        path = Path(source)
        xdatcar = path.name.upper().startswith("XDATCAR") and path.suffix.lower() not in (
            ".gz",
            ".bz2",
            ".xz",
        )
        if xdatcar or path.suffix.lower() in (".xyz", ".extxyz"):
            with path.open(encoding="utf8") as stream:
                yield from _text_frames(stream, xdatcar)
        else:
            yield from iread(path, index=":", parallel=False)
    else:
        if isinstance(source, Atoms):
            raise TypeError("Use [atoms] for a single trajectory frame")
        yield from source() if callable(source) else source


def iter_frames(
    source,
    *,
    start=0,
    stop=None,
    step=1,
    coordinates="wrapped",
    id_key=None,
    boundary="complete",
    repeat=(1, 1, 1),
    preset=None,
    bond_rules=None,
):
    """Yield (zero-based source index, Scene) for a forward slice of ASE frames.

    'input' preserves Cartesian coordinates. 'unwrap' assumes minimum-image
    steps relative to the previous fractional positions in the current cell.
    Without IDs tracking assumes stable input order, including same-element atoms.
    The source index and optional ASE info fields step, time and time_unit are
    kept in scene metadata. The slice stride does not imply a simulation step.
    """
    if (
        type(start) is not int
        or start < 0
        or type(step) is not int
        or step < 1
        or (stop is not None and (type(stop) is not int or stop < 0))
    ):
        raise ValueError("Use nonnegative start/stop and positive step")
    if coordinates not in ("wrapped", "input", "unwrap"):
        raise ValueError("coordinates must be wrapped, input or unwrap")
    previous = None
    reference = None
    index = 0
    with closing(_read(source)) as frames:
        while stop is None or index < stop:
            try:
                atoms = next(frames)
            except StopIteration:
                break
            except (ValueError, IndexError, TypeError, RuntimeError, OSError) as exc:
                raise ValueError(f"Frame {index}: {exc}") from exc
            if not isinstance(atoms, Atoms):
                raise TypeError(f"Frame {index}: expected ASE Atoms")
            try:
                ids, key = _identities(atoms, id_key)
                identity = (
                    key,
                    dict(zip(ids.tolist(), atoms.get_chemical_symbols())),
                    tuple(atoms.pbc),
                )
                if reference is None:
                    reference = identity
                elif reference != identity:
                    raise ValueError("Atom IDs, elements, order without IDs or periodicity changed")
                if (
                    not len(atoms)
                    or not np.isfinite(atoms.positions).all()
                    or not np.isfinite(atoms.cell.array).all()
                ):
                    raise ValueError("Expected a nonempty finite structure")
                raw = atoms.positions
                if coordinates == "unwrap" and atoms.pbc.any():
                    cell_rank(atoms.cell.array, atoms.pbc)
                    atoms = atoms.copy()
                    basis = atoms.cell.array[atoms.pbc]
                    if previous is not None:
                        base = np.array([previous[k] for k in ids]) @ basis
                        delta, ambiguous = minimum_image(raw - base, atoms.cell, atoms.pbc)
                        if ambiguous:
                            warnings.warn(
                                f"Frame {index}: near half a cell, verify minimum-image motion"
                            )
                        atoms.positions[:] = base + delta
                    # Transport only the periodic coordinates into the next cell.
                    # Changing a vacuum vector's tilt must not move a stationary slab.
                    scaled = atoms.positions @ np.linalg.pinv(basis)
                    previous = dict(zip(ids.tolist(), scaled))
                if index >= start and (index - start) % step == 0:
                    scene = load(
                        atoms,
                        preset=preset,
                        repeat=repeat,
                        boundary=boundary,
                        wrap=coordinates == "wrapped",
                        id_key=id_key,
                        bond_rules=bond_rules,
                    )
                    scene.source_positions = raw[scene.site_ids % len(atoms)]
                    info = FrameInfo(
                        index,
                        step=atoms.info.get("step"),
                        time=atoms.info.get("time"),
                        time_unit=atoms.info.get("time_unit"),
                    )
                    scene.metadata.update(info.to_metadata(), coordinates=coordinates)
                    yield index, scene
            except (ValueError, KeyError, np.linalg.LinAlgError) as exc:
                raise ValueError(f"Frame {index}: {exc}") from exc
            index += 1


def _batch(factory, one_shot, camera, backend, return_result, options):
    """Share a GL context and keep only the current frame during both passes."""
    if camera is None:
        camera = "independent"
    if not isinstance(camera, Camera) and camera not in (
        "independent",
        "shared",
        "locked",
        "first",
    ):
        raise ValueError("Use a Camera, independent, shared, locked or first")
    if "save_scene" in options or "output" in options:
        raise ValueError("Save individual results or use render_frames for image sequences")
    if "dpi" in options:
        validate_dpi(options["dpi"])
    maps = {
        key: options.pop(key)
        for key in ("atom_id_map", "depth_map", "max_map_bytes")
        if key in options
    }
    known_size = camera.size if isinstance(camera, Camera) else options.get("size")
    _check_maps(return_result, size=known_size, **maps)
    if camera in ("locked", "shared"):
        if options.get("pixels_per_angstrom") is not None:
            raise ValueError("Choose automatic fitting or an explicit pixel scale")
        if one_shot:
            if camera == "shared":
                raise ValueError("Shared scale needs a repeatable input or a factory")
            camera = "first"
        else:
            fit_options = {
                k: v for k, v in options.items() if k not in ("background", "pixels_per_angstrom")
            }
            with closing(factory()) as frames:
                scenes = (scene for _, scene in frames)
                if camera == "shared":
                    options["pixels_per_angstrom"] = Camera.shared_scale(scenes, **fit_options)
                    options["_panel_center"] = True
                    camera = "independent"
                else:
                    camera = Camera.fit(scenes, **fit_options)
                    for key in View.PROJECTION_KEYS:
                        options.pop(key, None)
    locked = camera if isinstance(camera, Camera) else None
    with _session(backend) as acquire, closing(factory()) as frames:
        for index, source in frames:
            first = camera == "first" and locked is None
            result = _render(
                acquire,
                source,
                frame=index,
                camera=locked,
                return_result=first or return_result,
                **maps,
                **options,
            )
            if first:
                locked = result.camera
                for key in View.PROJECTION_KEYS | {"pixels_per_angstrom"}:
                    options.pop(key, None)
            yield index, result.image if first and not return_result else result
            del result  # Release this frame's arrays before drawing the next one.


def _one_shot(source):
    return not isinstance(source, (str, Path)) and not callable(source) and iter(source) is source


def render_many(
    sources,
    *,
    camera="independent",
    backend="auto",
    return_result=False,
    atom_id_map=False,
    depth_map=False,
    max_map_bytes=None,
    **options,
):
    """Yield images or results. Optional maps and their byte limit apply per frame.

    As in render(), maps require return_result=True. The dpi option sets print
    resolution in image.info without changing the projection. Close the iterator
    when stopping early and consume results incrementally for bounded memory.
    """
    options.update(atom_id_map=atom_id_map, depth_map=depth_map, max_map_bytes=max_map_bytes)

    def factory():
        items = iter(sources() if callable(sources) else sources)
        with closing(items) if hasattr(items, "close") else nullcontext():
            yield from enumerate(items)

    with closing(
        _batch(factory, _one_shot(sources), camera, backend, return_result, options)
    ) as batch:
        for _, result in batch:
            yield result
            del result


def _trajectory_batch(source, camera, backend, options, **selection):
    """Use identical frame selection and camera fitting for images and video."""
    factory = partial(iter_frames, source, **selection)
    return _batch(factory, _one_shot(source), camera, backend, False, options)


def render_frames(
    source,
    directory,
    *,
    start=0,
    stop=None,
    step=1,
    coordinates="wrapped",
    camera="locked",
    id_key=None,
    boundary="complete",
    repeat=(1, 1, 1),
    bond_rules=None,
    backend="auto",
    frame_format="png",
    overwrite=False,
    **options,
):
    """Write individual PNG, TIFF or PDF files and return the number saved.

    frame_format selects the file suffix (png, tif, tiff or pdf). Files retain the
    source frame numbers. Pass dpi to set print resolution independently of size.
    """

    if type(overwrite) is not bool:
        raise TypeError("overwrite must be a boolean")
    suffix = "." + frame_format.lower().removeprefix(".") if isinstance(frame_format, str) else ""
    if suffix not in IMAGE_SUFFIXES:
        raise ValueError(f"Choose a frame_format from {', '.join(IMAGE_SUFFIXES)}")
    frames = _trajectory_batch(
        source,
        camera,
        backend,
        options,
        start=start,
        stop=stop,
        step=step,
        coordinates=coordinates,
        id_key=id_key,
        boundary=boundary,
        repeat=repeat,
        bond_rules=bond_rules,
    )
    directory = Path(directory)
    count = 0
    with closing(frames) as batch:
        for index, image in batch:
            path = directory / f"frame_{index:04d}{suffix}"
            if isinstance(source, (str, Path)):
                check_paths([source], [path])
            save_image(image, path, overwrite=overwrite)
            del image
            count += 1
    if not count:
        raise ValueError("Empty trajectory selection")
    return count
