"""Compact render measurements and opt-in NumPy files, independent of scene replay."""

import json
import os
from collections.abc import Mapping
from contextlib import ExitStack
from dataclasses import asdict, dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from ._paths import check_paths, publish

ARRAY_UNITS = {
    "positions": "angstrom",
    "centers": "px",
    "depths": "angstrom",
    "radii_px": "px",
    "elements": "symbol",
    "site_ids": "site",
    "images": "lattice translation",
    "source_ids": "source ID",
    "visible_mask": "boolean",
    "atom_id_map": "display index (-1 for no atom)",
    "depth_map": "angstrom (+inf for background)",
}


@dataclass(frozen=True)
class RenderSettings:
    """Only fixed-size information. Never retain a scene or a mesh in a result."""

    preset: str
    style: str
    ss: int
    show_cell: bool
    cell: tuple
    periodic: tuple | None
    surface_count: int
    background: str | None

    @classmethod
    def capture(cls, scene, view, background):
        pbc = scene.metadata.get("periodic")
        return cls(
            scene.preset,
            view.style,
            view.ss,
            view.cell,
            tuple(map(tuple, scene.cell.tolist())),
            None if pbc is None else tuple(map(bool, pbc)),
            len(scene.surfaces),
            None if view.transparent else background,
        )


def describe(result):
    """Summarize a result without materializing atom columns or pixel maps."""
    image = result.image
    return {
        "format": "acoord.render/1",
        "image": {"size": image.size, "mode": image.mode, "dpi": image.info.get("dpi")},
        "camera": result.camera.to_dict(),
        "origin": result.origin,
        "clipped": result.clipped,
        "frame": asdict(result.frame) if result.frame is not None else None,
        "settings": asdict(result._settings) if result._settings is not None else None,
        "atom_count": len(result.atoms),
        "map_nbytes": result.map_nbytes,
        "coordinates": {
            "positions": "scene angstrom, add origin for absolute coordinates",
            "pixels": "x right, y down from top left, first center (0.5, 0.5)",
            "depth": "angstrom from camera center plane, positive away from viewer",
            "order": "atom rows by display index, pixel maps indexed [y, x]",
        },
        "arrays": {},
    }


def array_paths(arrays):
    """Allow only public columns and maps; never evaluate arbitrary attributes."""
    if arrays is None:
        return {}
    if not isinstance(arrays, Mapping):
        raise TypeError("arrays must map array names to .npy paths")
    paths = {}
    for name, path in arrays.items():
        if name not in ARRAY_UNITS:
            raise ValueError(f"Unknown array {name!r}. Choose from {', '.join(ARRAY_UNITS)}")
        path = Path(path)
        if path.suffix.lower() != ".npy":
            raise ValueError(f"Choose a .npy file for {name}")
        paths[name] = path
    return paths


def save(result, path, arrays, overwrite):
    """Stage all files, one column at a time, then publish the manifest last."""
    if type(overwrite) is not bool:
        raise TypeError("overwrite must be a boolean")
    path = Path(path)
    if path.suffix.lower() != ".json":
        raise ValueError("Choose a .json render metadata file")
    paths = array_paths(arrays)
    outputs = [*paths.values(), path]
    check_paths((), outputs)
    for target in outputs:
        if not overwrite and (target.exists() or target.is_symlink()):
            raise FileExistsError(target)
    doc = describe(result)
    with ExitStack() as stack:
        staged = {}
        for target in outputs:
            target.parent.mkdir(parents=True, exist_ok=True)
            folder = stack.enter_context(TemporaryDirectory(dir=target.parent))
            staged[target] = Path(folder) / "data"
        for name, target in paths.items():
            data = getattr(result, name)
            if data is None:
                if name == "source_ids":
                    raise ValueError("Source identity is unavailable for this scene")
                flag = "depth_map" if name == "depth_map" else "atom_id_map"
                raise ValueError(f"Request {flag}=True when rendering to export {name}")
            with staged[target].open("wb") as stream:
                np.save(stream, data, allow_pickle=False)
            try:
                relative = Path(os.path.relpath(target, path.parent))
            except ValueError:  # Windows drives may differ.
                relative = target.absolute()
            doc["arrays"][name] = {
                "path": relative.as_posix(),
                "shape": data.shape,
                "dtype": data.dtype.str,
                "unit": ARRAY_UNITS[name],
            }
            del data
        staged[path].write_text(json.dumps(doc, indent=2, allow_nan=False) + "\n", encoding="utf8")
        for target in outputs:
            publish(staged[target], target, overwrite)
