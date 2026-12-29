"""View and per-site display rules, independent of the input file."""

from dataclasses import dataclass, replace

import numpy as np
from PIL import ImageColor


@dataclass(frozen=True)
class View:
    style: str = "ball-stick"
    view: str = "top"
    rotate: tuple = (0.0, 0.0, 0.0)
    size: tuple = (1920, 1920)
    ss: int = 3
    cell: bool = True
    opacity: float | None = None
    mode: str = "back"
    axes: bool | None = None

    def __post_init__(self):
        if (
            self.style not in ("spacefill", "ball-stick")
            or self.mode not in ("front", "back")
            or self.view not in ("top", "side", "end")
        ):
            raise ValueError("Unknown style, view or mode")
        if (
            len(self.size) != 2
            or any(type(x) is not int or x < 1 for x in (*self.size, self.ss))
            or (self.opacity is not None and not 0 <= self.opacity <= 1)
            or type(self.cell) is not bool
        ):
            raise ValueError("Invalid size, sampling, cell or opacity")
        if self.axes is not None and type(self.axes) is not bool:
            raise ValueError("axes must be boolean or None")
        angles = np.asarray(self.rotate, float)
        if angles.shape != (3,) or not np.isfinite(angles).all():
            raise ValueError("rotate needs three finite angles")
        object.__setattr__(self, "rotate", tuple(angles.tolist()))
        object.__setattr__(self, "size", tuple(self.size))

    def updated(self, **kwargs):
        return replace(self, **kwargs)

    def matrix(self):
        # Right-handed active rotations in fixed screen axes. Points are row vectors.
        rx, ry, rz = np.radians(self.rotate)
        a, b, c = np.cos([rx, ry, rz])
        u, v, w = np.sin([rx, ry, rz])
        return (
            np.array([[1, 0, 0], [0, a, u], [0, -u, a]])
            @ np.array([[b, 0, -v], [0, 1, 0], [v, 0, b]])
            @ np.array([[c, w, 0], [-w, c, 0], [0, 0, 1]])
        )


def image_vector(image):
    """Validate a signed lattice translation without truncating floats or booleans."""
    values = np.asarray(image, dtype=object)
    if values.shape != (3,) or any(
        isinstance(x, bool) or not isinstance(x, (int, np.integer))
        or abs(int(x)) > 2**31 - 1 for x in values
    ):
        raise ValueError("image must contain three signed 32-bit integers")
    return values.astype(np.int64)


def select(scene, *, element=None, site=None, index=None, frac=None, image=None):
    """Intersect selectors. site uses the expanded cell, index a single displayed image."""
    result = np.ones(len(scene.symbols), bool)
    for key, value, values in (
        ("element", element, scene.symbols),
        ("site", site, scene.site_ids),
        ("index", index, np.arange(len(result))),
    ):
        if value is None:
            continue
        wanted = np.atleast_1d(value)
        if wanted.ndim != 1 or not np.isin(wanted, values).all():
            raise ValueError(f"Unknown {key} in {value}")
        result &= np.isin(values, wanted)
    if image is not None:
        result &= np.all(scene.images == image_vector(image), axis=1)
    if frac is not None:
        if not isinstance(frac, dict):
            raise TypeError("frac must map axes to bounds")
        coords = scene.positions @ np.linalg.inv(scene.cell)
        for axis, limits in frac.items():
            if axis not in ("a", "b", "c"):
                raise ValueError("Use a, b or c for fractional bounds")
            lo, hi = limits
            if not np.isfinite([lo, hi]).all() or lo > hi:
                raise ValueError("Invalid bounds")
            f = coords[:, "abc".index(axis)]
            result &= (f >= lo - 1e-8) & (f <= hi + 1e-8)
    return np.flatnonzero(result)


def rule(
    scene, *, color=None, radius=None, scale=None, style=None, visible=None, **selector
):
    ids = select(scene, **selector)
    if not len(ids):
        raise ValueError("No atoms matched selection")
    if color is not None:
        if isinstance(color, str):
            color = np.array(ImageColor.getrgb(color)) / 255
        color = np.array(color, float)
        if color.shape != (3,) or not ((color >= 0) & (color <= 1)).all():
            raise ValueError("Use #RRGGBB or three RGB components in [0,1]")
        color = color.tolist()
    if radius is not None and scale is not None:
        raise ValueError("Choose radius or scale")
    if any(not np.isfinite(x) or x <= 0 for x in (radius, scale) if x is not None):
        raise ValueError("Radius and scale must be positive")
    if style not in (None, "spacefill", "ball-stick"):
        raise ValueError("Invalid local style")
    if visible is not None and type(visible) is not bool:
        raise ValueError("visible must be boolean")
    attrs = {
        "color": color,
        "radius": radius,
        "scale": scale,
        "style": style,
        "visible": visible,
    }
    if all(v is None for v in attrs.values()):
        raise ValueError("No local style specified")
    return {"index": ids.tolist(), **{k: v for k, v in attrs.items() if v is not None}}


def resolve(scene, style):
    n = len(scene.symbols)
    sticks = np.full(n, style == "ball-stick")
    visible = np.ones(n, bool)
    colors = scene.colors.copy()
    scales = np.ones(n)
    absolute = np.zeros(n)
    for r in scene.rules:
        ids = r["index"]
        if "color" in r:
            colors[ids] = r["color"]
        if "style" in r:
            sticks[ids] = r["style"] == "ball-stick"
        if "visible" in r:
            visible[ids] = r["visible"]
        if "radius" in r or "scale" in r:
            absolute[ids] = r.get("radius", 0)
            scales[ids] = r.get("scale", 1)
    fill = scene.radii if scene.spacefill_radii is None else scene.spacefill_radii
    radii = np.where(
        absolute > 0,
        absolute,
        scales * np.where(sticks, scene.radii * scene.material.ball_scale, fill),
    )
    return colors, radii, sticks, visible
