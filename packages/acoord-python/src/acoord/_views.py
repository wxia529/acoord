"""Resolve display settings, lattice orientations and camera bounds without GL."""

from dataclasses import replace
from itertools import product

import numpy as np

from .appearance import View, resolve
from .camera import Camera
from .scene import Scene, load
from .styles import Style, apply, preset_values, surface_layers


def _basis(cell, view):
    # Look down the oriented face normal, with the first vector horizontal.
    axes = {"top": (0, 1), "side": (0, 2), "end": (1, 2)}
    if view not in axes:
        raise ValueError("Unknown view")
    a, b = cell[list(axes[view])]
    x = a / np.linalg.norm(a)
    z = np.cross(x, b)
    z /= np.linalg.norm(z)
    return np.stack([x, np.cross(z, x), z], axis=1)


def _view_axes(cell):
    """Orient a sheet face-on or a wire horizontally, without changing its lattice."""
    present = cell.any(axis=1)
    if present.all():
        return cell
    vectors = cell[present]
    if not len(vectors):
        raise ValueError("A lattice view needs a nonzero cell vector")
    a = vectors[0]
    if len(vectors) == 1:
        # Choose a stable transverse direction for the camera only.
        x = a / np.linalg.norm(a)
        b = np.eye(3)[np.argmin(abs(x))]
        b -= (b @ x) * x
    else:
        b = vectors[1]
    return np.stack([a, b, np.cross(a, b)])


_CORNERS = np.array(list(product((0, 1), repeat=3)))


def _prepare(source, preset=None, appearance=None, **options):
    """Resolve exactly the same styles, visibility and view for fitting and drawing."""
    if appearance is not None and (preset is not None or not isinstance(appearance, Style)):
        raise ValueError("Use appearance=Style(...) without preset")
    settings = {k: options.pop(k) for k in View.__dataclass_fields__ if k in options}
    if isinstance(source, Scene) and options:
        raise ValueError(f"Unexpected options: {list(options)}")
    if isinstance(source, Scene):
        scene = source if preset is None else source.with_preset(preset)
    else:
        scene = load(source, preset=preset, **options)
    if appearance is not None:
        scene = replace(scene).configure(appearance=appearance)
    source_scene = scene
    custom = scene.appearance_doc is not None
    config = (
        scene.appearance_doc["frozen"]
        if custom
        else preset_values("acoord" if scene.preset == "acoord" else "vesta")
    )
    if not custom and scene._saved_fog is not None:
        config = {**config, "fog": scene._saved_fog}
    if custom:
        scene = apply(scene, config)
        settings.setdefault("cell", scene.view.cell and config["cell"]["visible"])
        if scene.view.axes is None and not scene.molecular:
            settings.setdefault("axes", config["axes"]["visible"])
    view = scene.view.updated(**settings)
    layers = list(surface_layers(scene, config, view.opacity, custom))
    if custom:
        scene = replace(scene, surfaces=[mesh for mesh, _ in layers])
    if view.cell and not scene.has_cell:
        raise ValueError("Showing a cell requires independent nonzero lattice vectors")
    return source_scene, scene, view, config, layers


def _orientation(scene, view):
    """Resolve the observer (+z) and projected up (+y) before screen rotations."""
    basis = np.eye(3) if scene.molecular else scene.cell
    axes = _view_axes(basis)

    def scaled(vector):
        # View validates finite, nonzero triples. Only their direction matters.
        return np.asarray(vector) / np.max(np.abs(vector))

    def direction(vector, name):
        if np.any((np.asarray(vector) != 0) & ~basis.any(axis=1)):
            raise ValueError(f"{name} refers to a missing cell vector")
        return scaled(vector) @ basis

    if view.normal is not None:
        present = scene.cell.any(axis=1)
        rank = scene.cell_rank
        if rank == 2 and not np.asarray(view.normal)[present].any():
            # The missing axis denotes the sheet normal. Respect the cyclic
            # order of a,b,c so (0,1,0) points along c × a for an ac sheet.
            k = int(np.argmin(present))
            z = np.cross(scene.cell[(k + 1) % 3], scene.cell[(k + 2) % 3])
            z *= np.sign(view.normal[k])
        elif rank == 3:
            # The reciprocal normal satisfies a·n=h, b·n=k, c·n=l.
            z = np.linalg.solve(scene.cell, scaled(view.normal))
        else:
            raise ValueError("A Miller normal requires a full cell or the normal of a 2D sheet")
    elif view.direction is not None:
        z = direction(view.direction, "direction")
    else:
        default = _basis(axes, view.view)
        if view.up is None:
            return default @ view.matrix()
        z = default[:, 2]
    z = z / np.linalg.norm(z)
    if view.up is not None:
        up = direction(view.up, "up")
        x = np.cross(up, z)
        if np.linalg.norm(x) <= 1e-8 * np.linalg.norm(up):
            raise ValueError("up must not be parallel to the viewing direction")
    elif view.normal is not None and 0 in view.normal:
        # The first in-plane lattice vector is horizontal, as in the named views.
        x = scene.cell[view.normal.index(0)]
    else:
        # Otherwise project the first nonparallel axis onto the image plane.
        for axis in axes:
            y = np.cross(z, axis)
            if np.linalg.norm(y) > 1e-8 * np.linalg.norm(axis):
                x = np.cross(y, z)
                break
        else:
            raise ValueError("Cannot find a horizontal axis, specify up")
    x = x / np.linalg.norm(x)
    return np.stack([x, np.cross(z, x), z], axis=1) @ view.matrix()


def _axes_reserve(scene, view, rot, config):
    from ._framing import axis_icon

    cell = np.eye(3) if scene.molecular else scene.cell
    labels = "xyz" if scene.molecular else "abc"
    _, anchor, gap = axis_icon(cell @ rot, view.size, config["axes"], labels)
    return view.size[1] - anchor[1] + gap


def _fit(scenes, *, shared, **options):
    """Scan geometry once. Never retain the whole sequence or create a GL context."""
    from ._framing import Frustum, bounds

    rot = size = None
    lens = frustum = None
    shared_ppa = np.inf
    low, high = np.full(3, np.inf), np.full(3, -np.inf)
    max_span = np.zeros(3)
    reserve = 0
    fill = 1.0
    axes = False
    for item in scenes:
        _, scene, view, config, _ = _prepare(item, **options)
        if size is None:
            size = view.size
        elif size != view.size:
            raise ValueError("Use the same output size for all panels")
        if rot is None or shared:
            rot = _orientation(scene, view)
        spec = config["camera"]
        previous_margin = (fill, reserve)
        fill = min(fill, spec["fit"] * (2 if spec["framing"] == "cell" else 1))
        show_axes = view.axes if view.axes is not None else not scene.molecular
        if show_axes:
            axes = True
            reserve = max(reserve, _axes_reserve(scene, view, rot, config))
        if lens is None:
            lens = (view.projection, view.fov)
        elif lens != (view.projection, view.fov):
            raise ValueError("Use the same projection and fov for all panels")
        if view.projection == "perspective" and (
            shared or frustum is None or previous_margin != (fill, reserve)
        ):
            frustum = Frustum(size, view.fov, fill, reserve=reserve)
            # If later frames need larger margins, conservatively refit the
            # preceding bounds without reading the trajectory a second time.
            if not shared and np.isfinite(low[0]):
                frustum.include(low + _CORNERS * (high - low))
        _, radii, sticks, visible = resolve(scene, view.style)
        lo, hi = bounds(
            scene,
            scene.positions @ rot,
            radii,
            visible,
            sticks,
            _CORNERS @ scene.cell @ rot,
            np.zeros(3),
            rot,
            view,
            frustum,
        )
        low, high = np.minimum(low, lo), np.maximum(high, hi)
        max_span = np.maximum(max_span, hi - lo)
        if shared and frustum is not None:
            shared_ppa = min(shared_ppa, frustum.fit(lo, hi)[1])
    if rot is None:
        raise ValueError("Cannot fit an empty sequence")
    if frustum is not None:
        if shared:
            return float(shared_ppa)
        mid, ppa, half_depth = frustum.fit(low, high)
        return Camera(
            size,
            mid @ rot.T,
            rot,
            ppa,
            half_depth,
            (0, -(reserve // 2)),
            axes,
            projection="perspective",
            fov=view.fov,
        )
    span = max_span if shared else high - low
    w, h = size
    if reserve >= h:
        raise ValueError("Canvas too small for axes, increase size or use axes=False")
    ppa = float(fill / max(span[0] / w, span[1] / (h - reserve), 1e-12))
    if shared:
        return ppa
    mid = (low + high) * 0.5
    mid[1] -= reserve / (2 * ppa)
    # Leave space for the depth of screen-space cell markers on thin cells.
    return Camera(size, mid @ rot.T, rot, ppa, max(span[2] / 1.9, 3 / ppa), axes=axes)
