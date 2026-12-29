"""View and per-site display rules, independent of the input file."""

from dataclasses import dataclass, replace
from numbers import Real

import numpy as np
from PIL import ImageColor

from ._export import DEFAULT_DPI, validate_dpi
from ._periodic import fractional_coordinates, minimum_image
from .annotations import _anchor


def validate_projection(projection, fov):
    """Validate the lens independently of view orientation and rendering style."""
    if projection not in ("orthographic", "perspective"):
        raise ValueError("Choose projection='orthographic' or 'perspective'")
    if isinstance(fov, bool) or not isinstance(fov, Real) or not 0 < fov < 180:
        raise ValueError("Vertical fov must be between 0 and 180 degrees, exclusive")
    return float(fov)


@dataclass(frozen=True)
class View:
    """A named view, real-space direction or reciprocal normal, then screen rotations."""

    PROJECTION_KEYS = frozenset(
        {"size", "rotate", "view", "direction", "normal", "up", "projection", "fov"}
    )

    style: str = "ball-stick"
    view: str = "top"
    rotate: tuple = (0.0, 0.0, 0.0)
    size: tuple = (1920, 1920)
    ss: int = 3
    cell: bool = True
    opacity: float | None = None
    mode: str = "back"
    axes: bool | None = None
    direction: tuple | None = None
    normal: tuple | None = None
    up: tuple | None = None
    transparent: bool = False
    dpi: float = DEFAULT_DPI
    projection: str = "orthographic"
    fov: float = 45.0

    def __post_init__(self):
        object.__setattr__(self, "fov", validate_projection(self.projection, self.fov))
        object.__setattr__(self, "dpi", validate_dpi(self.dpi))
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
        if type(self.transparent) is not bool:
            raise ValueError("transparent must be boolean")
        if sum((self.direction is not None, self.normal is not None, self.view != "top")) > 1:
            raise ValueError("Choose one of view, direction or normal")
        for key in ("direction", "normal", "up"):
            vector = getattr(self, key)
            if vector is None:
                continue
            values = np.asarray(vector, dtype=object)
            if values.shape != (3,) or any(
                isinstance(x, bool) or not isinstance(x, (int, float, np.integer, np.floating))
                for x in values
            ):
                raise ValueError(f"{key} needs three numeric components")
            values = values.astype(float)
            if not np.isfinite(values).all() or not values.any():
                raise ValueError(f"{key} needs a finite nonzero vector")
            object.__setattr__(self, key, tuple(values.tolist()))
        angles = np.asarray(self.rotate, float)
        if angles.shape != (3,) or not np.isfinite(angles).all():
            raise ValueError("rotate needs three finite angles")
        object.__setattr__(self, "rotate", tuple(angles.tolist()))
        object.__setattr__(self, "size", tuple(self.size))

    def updated(self, **kwargs):
        # A new base view replaces a saved one, including its old roll constraint.
        if kwargs.get("direction") is not None or kwargs.get("normal") is not None:
            if "view" in kwargs:
                raise ValueError("Choose one of view, direction or normal")
            kwargs["view"] = "top"
        if "view" in kwargs:
            for key in ("direction", "normal", "up"):
                kwargs.setdefault(key, None)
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
        isinstance(x, bool) or not isinstance(x, (int, np.integer)) or abs(int(x)) > 2**31 - 1
        for x in values
    ):
        raise ValueError("image must contain three signed 32-bit integers")
    return values.astype(np.int64)


def anchor_index(scene, ref):
    """Resolve a zero-image site or an explicit (site, image), including JSON arrays."""
    site, image = _anchor(tuple(ref) if isinstance(ref, list) else ref)
    indices = scene.select(site=site, image=image)
    if len(indices) != 1:
        raise ValueError(f"Expected one displayed image of site {site} at {image}")
    return int(indices[0])


def _finite_number(value):
    return isinstance(value, Real) and not isinstance(value, bool) and np.isfinite(value)


def _within(scene, within, mic):
    if not isinstance(within, (tuple, list)) or len(within) != 2:
        raise ValueError("within requires (anchor, radius in Å)")
    ref, radius = within
    if not _finite_number(radius) or radius < 0:
        raise ValueError("within requires a finite nonnegative radius in Å")
    if mic and isinstance(ref, (tuple, list)):
        raise ValueError("Choose an explicit image or mic=True with an integer site")
    vectors = scene.positions - scene.positions[anchor_index(scene, ref)]
    if not np.isfinite(vectors).all():
        raise ValueError("Distance selection requires finite atom positions")
    if mic:
        periodic = scene.metadata.get("periodic", [True] * 3)
        if not scene.has_cell or not any(periodic):
            raise ValueError("mic=True requires a periodic cell")
        vectors, _ = minimum_image(vectors, scene.cell, periodic)
    return np.linalg.norm(vectors, axis=1) <= radius + 1e-8


def _fragment(scene, anchor):
    """Join bonded instances, keeping different images of a site distinct."""
    start = anchor_index(scene, anchor)
    # Union-find keeps one parent per atom, without copying the adjacency graph.
    n = len(scene.symbols)
    parent = list(range(n))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, j, _ in scene.bonds:
        parent[root(j)] = root(i)
    target = root(start)
    return np.fromiter((root(i) == target for i in range(n)), bool, count=n)


def _coordination(scene, wanted):
    """Count drawable bonds in the whole scene before intersecting selectors."""
    from .styles import preset_values, resolve_overrides

    bounds = wanted if isinstance(wanted, (list, tuple)) else (wanted, wanted)
    if (
        len(bounds) != 2
        or any(isinstance(n, bool) or not isinstance(n, (int, np.integer)) for n in bounds)
        or not 0 <= bounds[0] <= bounds[1]
    ):
        raise ValueError("coordination requires a nonnegative integer or inclusive (min, max)")
    if scene.appearance_doc is not None:
        config = scene.appearance_doc["frozen"]
        rules, bonds = resolve_overrides(scene, config)
        scene = replace(scene, rules=rules, bond_styles=bonds)
    else:
        config = preset_values("acoord" if scene.preset == "acoord" else "vesta")
    sticks, visible = _display_masks(scene, scene.view.style)
    degree = np.zeros(len(visible), dtype=np.intp)
    for _, (i, j, _) in displayed_bonds(scene, sticks, visible, config["bonds"]):
        degree[i] += 1
        degree[j] += 1
    return visible & (degree >= bounds[0]) & (degree <= bounds[1])


def source_id_array(ids):
    """Keep integer identities exact when a Python list spans int64 and uint64."""
    values = np.asarray(ids)
    if (
        values.dtype.kind == "f"
        and isinstance(ids, (tuple, list))
        and all(isinstance(i, (int, np.integer)) and 0 <= int(i) < 2**64 for i in ids)
    ):
        return np.asarray(ids, dtype=np.uint64)
    return values


def select(
    scene,
    *,
    element=None,
    site=None,
    index=None,
    frac=None,
    image=None,
    source_id=None,
    cart=None,
    within=None,
    mic=False,
    bonded_to=None,
    fragment=None,
    coordination=None,
):
    """Intersect selectors on displayed instances in display-index order.

    cart uses inclusive x/y/z bounds in scene Å. within=(anchor, radius) includes
    the anchor and measures displayed distances unless mic=True. Minimum-image
    distances keep every matching copy. bonded_to follows direct graph edges,
    fragment includes the anchor and all reachable instances, even if hidden.
    Anchors are zero-image site integers or (site, image) pairs. Only coordination
    depends on styling. It matches visible atoms by drawable bond count (an
    integer or inclusive range), including dashed bonds, before camera occlusion.
    """
    if not isinstance(mic, bool):
        raise TypeError("mic must be a boolean")
    if mic and within is None:
        raise ValueError("mic=True requires within")
    result = np.ones(len(scene.symbols), bool)
    if source_id is not None and scene.source_ids is None:
        raise ValueError("Source identity is unavailable for this scene")
    for key, value, values in (
        ("element", element, scene.symbols),
        ("source_id", source_id, scene.source_ids),
        ("site", site, scene.site_ids),
        ("index", index, np.arange(len(result))),
    ):
        if value is None:
            continue
        wanted = np.atleast_1d(source_id_array(value) if key == "source_id" else value)
        if key == "source_id" and wanted.size and wanted.dtype.kind not in "iuU":
            raise ValueError("Expected integer or string source IDs")
        if wanted.ndim != 1 or not np.isin(wanted, values).all():
            raise ValueError(f"Unknown {key} in {value}")
        result &= np.isin(values, wanted)
    if image is not None:
        shift = image_vector(image)
        if np.any((shift != 0) & ~np.asarray(scene.metadata.get("periodic", [True] * 3), bool)):
            raise ValueError("Nonzero image on a nonperiodic axis")
        result &= np.all(scene.images == shift, axis=1)
    for name, bounds, axes in (("frac", frac, "abc"), ("cart", cart, "xyz")):
        if bounds is None:
            continue
        if name == "frac" and not scene.has_cell:
            raise ValueError("Fractional selection requires a cell")
        if not isinstance(bounds, dict):
            raise TypeError(f"{name} must map axes to bounds")
        coords = scene.positions
        if name == "frac":
            coords = fractional_coordinates(coords, scene.cell)
        for axis, limits in bounds.items():
            if axis not in tuple(axes):
                raise ValueError(f"Use {', '.join(axes)} for {name} bounds")
            if name == "frac" and not scene.cell[axes.index(axis)].any():
                raise ValueError(f"Missing cell vector for fractional axis {axis}")
            pair = np.asarray(limits, dtype=object)
            if pair.shape != (2,) or not all(map(_finite_number, pair)) or pair[0] > pair[1]:
                raise ValueError(f"Invalid {name} bounds for {axis}")
            lo, hi = pair
            f = coords[:, axes.index(axis)]
            result &= (f >= lo - 1e-8) & (f <= hi + 1e-8)
    if within is not None:
        result &= _within(scene, within, mic)
    if bonded_to is not None:
        center = anchor_index(scene, bonded_to)
        neighbors = np.zeros(len(result), bool)
        for i, j, _ in scene.bonds:
            if i == center:
                neighbors[j] = True
            elif j == center:
                neighbors[i] = True
        result &= neighbors
    if fragment is not None:
        result &= _fragment(scene, fragment)
    if coordination is not None:
        result &= _coordination(scene, coordination)
    return np.flatnonzero(result)


def rule(scene, *, color=None, radius=None, scale=None, style=None, visible=None, **selector):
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


def displayed_bonds(scene, sticks, visible, bonds):
    """Yield indexed drawable edges before projection, clipping and occlusion."""
    if not sticks.any():
        return
    default = bonds.get("visible", True)
    for index, bond in enumerate(scene.bonds):
        i, j, _ = bond
        if (
            visible[i]
            and visible[j]
            and (sticks[i] or sticks[j])
            and scene.bond_styles.get(index, {}).get("visible", default)
        ):
            yield index, bond


def _display_masks(scene, style):
    n = len(scene.symbols)
    sticks = np.full(n, style == "ball-stick")
    visible = np.ones(n, bool)
    for r in scene.rules:
        ids = r["index"]
        if "style" in r:
            sticks[ids] = r["style"] == "ball-stick"
        if "visible" in r:
            visible[ids] = r["visible"]
    return sticks, visible


def resolve(scene, style):
    n = len(scene.symbols)
    sticks, visible = _display_masks(scene, style)
    colors = scene.colors.copy()
    scales = np.ones(n)
    absolute = np.zeros(n)
    for r in scene.rules:
        ids = r["index"]
        if "color" in r:
            colors[ids] = r["color"]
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
