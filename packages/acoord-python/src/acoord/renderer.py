"""Render single scenes and composited layers in a batch-local GL session."""

import warnings
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path

import moderngl as gl
import numpy as np
from PIL import Image, ImageColor

from . import _framing
from ._export import save_image, validate_output
from ._gl import FRAG, SHADE, Light, _instances, _overlay, _paint, _pick_atoms, _rod
from ._paths import check_paths, input_paths
from ._views import (
    _CORNERS,
    _axes_reserve,
    _basis,  # noqa: F401 - compatibility with the rendering examples
    _orientation,
    _prepare,
)
from .appearance import View, displayed_bonds, resolve
from .backend import open_context
from .camera import Camera, RenderResult
from .scene import Scene
from .spec import GEOMETRY as G
from .styles import rgb

__all__ = ["FRAG", "SHADE", "Light", "render", "render_layers"]


def _diameter(points):
    """Exact maximum separation, with bounded temporary storage even for large sheets."""
    from scipy.spatial import ConvexHull, QhullError
    from scipy.spatial.distance import cdist, pdist

    if len(points) > 1024:
        # A diameter connects hull vertices. Project flat sheets before running Qhull.
        centered = points - points.mean(axis=0)
        _, singular, axes = np.linalg.svd(centered, full_matrices=False)
        rank = np.count_nonzero(singular > singular[0] * 1e-12)
        if rank < 2:
            return np.ptp(centered @ axes[0])
        try:
            points = points[ConvexHull(centered @ axes[:rank].T).vertices]
        except QhullError:
            pass  # Nearly degenerate geometry can still be measured block by block.
    if len(points) <= 1024:
        return pdist(points).max(initial=0.0)
    blocks = [points[i : i + 1024] for i in range(0, len(points), 1024)]
    return max(cdist(a, b).max() for i, a in enumerate(blocks) for b in blocks[i:])


def _depth_weights(pos, visible, config):
    """D5d uses visible atom centers in camera space, independent of vacuum and zoom."""
    fog = config.get("fog", {})
    if fog.get("mode") != "depth":
        return None
    points = pos[visible]
    weights = np.zeros(len(pos))
    if len(points) > 1 and np.ptp(points[:, 2]) > 0:
        span = max(_diameter(points), 1e-9)
        depth = points[:, 2].max() - points[:, 2]
        weights[visible] = np.clip(fog["strength"] * (depth / span - fog["clear_zone"]), 0, 1)
    return weights


def _corner_groups(groups, upper):
    """Conservatively bound orthographic instances by their transformed unit cubes."""
    for items, gloss, sphere in groups:
        if len(items):
            data = np.asarray(items, dtype="f")
            # Both the unit sphere and the rod (local z in [0, 1]) fit [-1, 1]³.
            reach = np.abs(data[:, 3:12].reshape(-1, 3, 3)[:, :, :2]).sum(axis=1)
            items = data[np.all(data[:, :2] - reach <= upper, axis=1)]
        yield items, gloss, sphere


def _objects(
    scene, pos, radii, box, sticks, show_cell, colors, visible, cell_edges=None, config=None, weights=None
):
    spheres = [
        np.concatenate([p, (np.eye(3) * r).ravel(), c])
        for p, r, c, show in zip(pos, radii, colors, visible)
        if show
    ]
    if weights is not None and spheres:
        w = weights[visible]
        spheres = np.column_stack((spheres, w, w))
    yield spheres, scene.material.gloss, True
    rods = []
    rod_weights = []
    lines = []
    calibrated = scene.material.curvature > 0
    split_weight = G["splitWeight"] if calibrated else 0.45
    bonds = config["bonds"] if config else {}
    split_weight = bonds.get("split", split_weight)
    for index, (i, j, dashed) in displayed_bonds(scene, sticks, visible, bonds):
        local = scene.bond_styles.get(index, {})
        color = local.get("color", bonds.get("color", "auto"))
        fixed = None if color == "auto" else rgb(color)
        radius = local.get("radius", scene.material.bond_radius)
        p, q = pos[i], pos[j]
        vec = q - p
        if dashed:
            for n in range(G["dashCount"]):
                t = G["dashStart"] + n * G["dashSpacing"]
                lines.append(
                    _rod(
                        p + t * vec,
                        p + (t + G["dashLength"]) * vec,
                        local.get("radius", G["dashRadius"]),
                        fixed or G["dashColor"],
                    )
                )
            continue
        fraction = np.clip(
            0.5 + split_weight * (radii[i] - radii[j]) / np.linalg.norm(vec), 0.01, 0.99
        )
        m = p + vec * fraction
        if weights is not None:
            mid = (1 - fraction) * weights[i] + fraction * weights[j]
            rod_weights.extend(((weights[i], mid), (mid, weights[j])))
        rods.extend(
            [
                _rod(p, m, radius, fixed or colors[i]),
                _rod(m, q, radius, fixed or colors[j]),
            ]
        )
    if show_cell and cell_edges is not None:
        lines.extend(cell_edges)
    elif show_cell:
        width, ink = (G["cellRadius"], G["cellColor"]) if calibrated else (0.007, [0.25] * 3)
        if config:
            width, ink = config["cell"]["width"], rgb(config["cell"]["color"])
        for i, bit in _framing.cell_edges(box, (1, 2, 4)):
            lines.append(_rod(box[i], box[i | bit], width, ink))
    if rod_weights:
        rods = np.column_stack((rods, rod_weights))
    yield rods, scene.material.bond_gloss, False
    yield lines, -1.0, False


@contextmanager
def _session(backend):
    """Lazy, batch-local GL ownership. No current-context or data cache across calls."""
    ctx = None

    def acquire():
        nonlocal ctx
        if ctx is None:
            ctx = open_context(backend)
            ctx.gc_mode = "context_gc"
            ctx.extra = {}
        return ctx

    try:
        yield acquire
    finally:
        if ctx is not None:
            try:
                with ctx:
                    ctx.extra.clear()
                    ctx.fbo = None
                    ctx.gc()
            finally:
                ctx.release()


def _check_maps(
    return_result, atom_id_map=False, depth_map=False, max_map_bytes=None, *, size=None
):
    """Validate before a batch can scan its inputs or force a first-frame result."""
    for name, enabled in (("atom_id_map", atom_id_map), ("depth_map", depth_map)):
        if type(enabled) is not bool:
            raise TypeError(f"{name} must be a boolean")
        if enabled and not return_result:
            raise ValueError(f"{name}=True requires return_result=True")
    if max_map_bytes is not None:
        if type(max_map_bytes) is not int or max_map_bytes < 0:
            raise ValueError("max_map_bytes must be a nonnegative integer")
        if not (atom_id_map or depth_map):
            raise ValueError("max_map_bytes requires atom_id_map or depth_map")
        if size is not None:
            w, h = View(size=size).size
            required = w * h * 4 * (atom_id_map + depth_map)
            if required > max_map_bytes:
                raise ValueError(
                    f"Requested maps need {required} bytes per frame, exceeding max_map_bytes={max_map_bytes}"
                )


def render(
    source,
    output=None,
    *,
    backend="auto",
    background=None,
    appearance=None,
    preset=None,
    save_scene=None,
    camera=None,
    return_result=False,
    atom_id_map=False,
    depth_map=False,
    max_map_bytes=None,
    pixels_per_angstrom=None,
    **options,
):
    """Render to Pillow or request a RenderResult with the actual projection.

    The default is view="top", projection="orthographic". For perspective,
    fov is the vertical angle in degrees and pixels_per_angstrom measures
    scale on the camera center plane. Automatic framing fits visible geometry.
    For wavefunctions, phase=True colors the |ψ|=iso surface by phase with
    default opacity 0.75. Pass phase_cmap for custom RGB. See load() for details.

    With return_result=True, atom_id_map and depth_map independently request
    opaque pixel-center hits. Depth is in Å, positive away from the camera
    relative to its central plane, with +inf for background. Transparent layers
    and 2D overlays are ignored. max_map_bytes caps the combined CPU output
    arrays per image (4 bytes per pixel per map), independent of supersampling.

    The output suffix selects PNG, TIFF or a single-page lossless raster PDF.
    dpi=600 by default. Changing dpi never resamples the image or moves atoms.
    transparent=True preserves alpha in all formats and returns RGBA. The RGB
    background is retained for later opaque renders of the same scene.
    save_scene records the final camera and background. Loading that scene
    reuses its camera until a new camera, view, rotation, size or scale is given.
    """
    with _session(backend) as acquire:
        return _render(
            acquire,
            source,
            output,
            camera=camera,
            background=background,
            appearance=appearance,
            preset=preset,
            save_scene=save_scene,
            return_result=return_result,
            atom_id_map=atom_id_map,
            depth_map=depth_map,
            max_map_bytes=max_map_bytes,
            pixels_per_angstrom=pixels_per_angstrom,
            **options,
        )


def render_layers(
    scenes,
    output=None,
    *,
    camera=None,
    space=None,
    backend="auto",
    background=None,
    pixels_per_angstrom=None,
    **options,
) -> Image.Image:
    """Render Scene layers in one depth buffer, downsampling only the final image.

    The first scene sets the view, background, cell, axes and sampling. With
    no explicit camera the view fits the combined geometry. Lighting, AO and
    bonds stay local to each scene. Transparent meshes share one depth pass.
    Equal opaque depths keep the first layer. Return a Pillow RGB/RGBA image.
    As in render(), the suffix selects PNG, TIFF or PDF. dpi sets the print scale.

    For different grid origins choose space='scene' to superimpose the local
    origins, or 'absolute' to preserve the displacement in Å. Camera coordinates
    are relative to the first origin, including subpixel translations.
    """
    if space not in (None, "scene", "absolute"):
        raise ValueError("Use space='scene' or space='absolute'")
    unknown = options.keys() - View.__dataclass_fields__.keys()
    if unknown:
        raise ValueError(f"Unexpected layer options: {sorted(unknown)}")
    scenes = tuple(scenes)
    if not scenes:
        raise ValueError("Expected at least one scene")
    if not all(isinstance(scene, Scene) for scene in scenes):
        raise TypeError("render_layers expects Scene objects. Use load() for each layer.")
    base = scenes[0]
    origin = base.absolute_positions((0, 0, 0))
    extra = []
    for scene in scenes[1:]:
        delta = scene.absolute_positions((0, 0, 0)) - origin
        if delta.any():
            if space is None:
                raise ValueError("Different grid origins: choose space='scene' or space='absolute'")
            if space == "absolute":
                scene = replace(
                    scene,
                    positions=scene.positions + delta,
                    surfaces=[m._mesh.shifted(delta) for m in scene.surfaces],
                )
        extra.append(scene)
    with _session(backend) as acquire:
        return _render(
            acquire,
            base,
            output,
            camera=camera,
            background=background,
            pixels_per_angstrom=pixels_per_angstrom,
            _extra=extra,
            **options,
        )


def _render(
    acquire,
    source,
    output=None,
    *,
    camera=None,
    return_result=False,
    atom_id_map=False,
    depth_map=False,
    max_map_bytes=None,
    frame=None,
    _panel_center=False,
    background=None,
    appearance=None,
    preset=None,
    save_scene=None,
    pixels_per_angstrom=None,
    _lighting=None,
    _cell_edges=None,
    _cell_nodes=None,
    _cell_pass=None,
    _extra=(),
    **options,
):
    known_size = camera.size if isinstance(camera, Camera) else options.get("size")
    _check_maps(return_result, atom_id_map, depth_map, max_map_bytes, size=known_size)
    if pixels_per_angstrom is not None and (
        type(pixels_per_angstrom) not in (float, int)
        or not np.isfinite(pixels_per_angstrom)
        or pixels_per_angstrom <= 0
    ):
        raise ValueError("Expected a positive finite pixel scale")
    if output is not None or save_scene is not None:
        if output is not None:
            output = validate_output(output)
        if save_scene is not None and Path(save_scene).suffix.lower() != ".json":
            raise ValueError("Choose a separate .json scene output")
        inputs = (
            input_paths(source, options.get("format"))
            + input_paths(options.get("potential"))
            + input_paths(options.get("imag"))
        )
        check_paths(inputs, (output, save_scene))
    projection_override = pixels_per_angstrom is not None or bool(
        options.keys() & View.PROJECTION_KEYS
    )
    if camera is not None:
        if not isinstance(camera, Camera):
            raise TypeError("Expected a Camera")
        if projection_override:
            raise ValueError("Locked camera already specifies size, orientation and pixel scale")
        options.update(size=camera.size, projection=camera.projection, fov=camera.fov)
        options.setdefault("axes", camera.axes)
    source_scene, scene, view, config, layers = _prepare(source, preset, appearance, **options)
    if camera is None and not projection_override and not _extra:
        camera = source_scene.camera
    custom = scene.appearance_doc is not None
    if background is None:
        background = source_scene.background or config["background"]
    if not isinstance(background, str):
        raise ValueError("Expected an RGB background color")  # noqa: TRY004 - public validation error
    rgb_background = ImageColor.getrgb(background)
    if len(rgb_background) != 3:
        raise ValueError("Expected an RGB background color")
    clear = (0, 0, 0, 0) if view.transparent else rgb_background
    size, ss, cell = view.size, view.ss, view.cell
    w, h = size
    if max_map_bytes is not None and known_size is None:
        _check_maps(return_result, atom_id_map, depth_map, max_map_bytes, size=size)
    standard = all(hook is None for hook in (_lighting, _cell_pass, _cell_edges, _cell_nodes))
    axes = standard and not scene.molecular if view.axes is None else view.axes
    if standard and config["cell"]["model"] == "screen":
        from functools import partial

        _cell_pass = partial(_framing.cell_pass, config=config["cell"])
    colors, radii, sticks, visible = resolve(scene, view.style)
    rot = _orientation(scene, view) if camera is None else np.asarray(camera.rotation)
    # A wire or sheet can sit arbitrarily far from zero on its open axes.
    center_geometry = scene.molecular or (not cell and scene.cell_rank < 3)
    if camera is not None:
        center = np.array(camera.center)
    elif center_geometry and not cell:
        center = scene.positions[visible].mean(axis=0) if visible.any() else np.zeros(3)
    else:
        center = scene.cell.sum(axis=0) * 0.5
    pos = (scene.positions - center) @ rot
    box = (_CORNERS @ scene.cell - center) @ rot
    auto_fit = camera is None and pixels_per_angstrom is None
    spec = config["camera"]
    fit = spec["fit"] if spec["framing"] == "balanced" else 2 * spec["fit"]
    frustum = None
    offset = camera.offset if camera is not None else (0, 0)
    if view.projection == "perspective":
        if camera is not None:
            frustum = _framing.Frustum(size, view.fov, offset=offset)
        elif auto_fit:
            frustum = _framing.Frustum(size, view.fov, fit)
        else:
            reserve = _axes_reserve(scene, view, rot, config) if axes else 0
            offset = (0, -(reserve // 2))
            frustum = _framing.Frustum(size, view.fov, reserve=reserve)
    if _extra and not (cell or visible.any() or scene.surfaces):
        lo, hi = np.full(3, np.inf), np.full(3, -np.inf)
    else:
        lo, hi = _framing.bounds(
            scene, pos, radii, visible, sticks, box, center, rot, view, frustum
        )
    overlays = []
    for source_layer in _extra:
        overrides = {k: options[k] for k in ("style", "opacity") if k in options}
        _, other, other_view, values, meshes = _prepare(source_layer, cell=False, **overrides)
        points = (other.positions - center) @ rot
        resolved = resolve(other, other_view.style)
        _, radius, rods, enabled = resolved
        if not (enabled.any() or meshes):
            continue
        low, high = _framing.bounds(
            other, points, radius, enabled, rods, None, center, rot, other_view, frustum
        )
        lo, hi = np.minimum(lo, low), np.maximum(hi, high)
        overlays.append((other, other_view, values, points, resolved))
        layers.extend(meshes)
    if not overlays and lo[0] == np.inf:
        raise ValueError("Nothing visible")
    extent = np.maximum(abs(lo), abs(hi))
    if not scene.molecular and (cell or scene.surfaces):
        extent = np.maximum(
            extent, abs(box).max(axis=0) + (G["cellRadius"] if scene.material.curvature else 0.007)
        )
    shift = np.zeros(3)
    if camera is None:
        centered = (
            center_geometry
            or _panel_center
            or (auto_fit and standard and spec["framing"] == "balanced")
        )
        if frustum is not None:
            shift, ppa, half_depth = frustum.fit(lo, hi, pixels_per_angstrom)
        elif centered:
            shift = (lo + hi) / 2
            if not center_geometry:
                shift[2] = 0.0
            if pixels_per_angstrom is not None and axes:
                shift[1] -= _axes_reserve(scene, view, rot, config) / (2 * pixels_per_angstrom)
        if frustum is not None or centered:
            pos -= shift
            box -= shift
            for _, _, _, points, _ in overlays:
                points -= shift
            center += rot @ shift
            lo, hi = lo - shift, hi - shift
            extent[:2] = (hi - lo)[:2] / 2
            if center_geometry:
                extent[2] = (hi[2] - lo[2]) / 2
        if frustum is not None:
            base_factor = 2 * ppa
        else:
            base_factor = (
                2 * pixels_per_angstrom
                if pixels_per_angstrom is not None
                else fit / max(extent[0] / w, extent[1] / h, 1e-12)
            )
            half_depth = max(extent[2] / 0.95, 1e-6)
    else:
        base_factor = camera.pixels_per_angstrom * 2
        half_depth = camera.half_depth

    weights = _depth_weights(pos, visible, config)

    def objects(ppa, *, picking=False):
        cell_edges = _cell_edges(box, ppa) if cell and _cell_edges else None
        return _objects(
            scene,
            pos,
            radii,
            box,
            sticks,
            cell and _cell_pass is None,
            colors,
            visible,
            cell_edges,
            config if custom else None,
            weights=None if picking else weights,
        )

    # Standard opaque passes can render just the compass corner with the
    # original viewport. Object transforms and AO inputs stay in scene space.
    can_probe = standard and not layers and not overlays and axes and auto_fit
    cached_groups = None

    def draw(fit, output=size):
        nonlocal cached_groups
        factor = base_factor * fit / 90 if fit != 90 else base_factor
        scale = (factor / w, factor / h, -1 / half_depth)
        inverse_distance = (factor / 2) / frustum.focal if frustum is not None else 0.0
        ctx = acquire()
        with ctx:
            ctx.gc()
            dims = (output[0] * ss, output[1] * ss)
            if max(dims) > ctx.info["GL_MAX_TEXTURE_SIZE"]:
                raise ValueError("Reduce size or ss for this GPU")
            key = "target" if output == size else "axes_target"
            target = ctx.extra.get(key)
            if target is None or target.size != dims:
                target = ctx.framebuffer([ctx.texture(dims, 4)], ctx.depth_texture(dims))
                ctx.extra[key] = target
            target.viewport = (0, 0, w * ss, h * ss)
            ctx.depth_func = "<"
            target.use()
            target.clear(*(v / 255 for v in clear[:3]), 0 if view.transparent else 1)
            ctx.enable_only(gl.DEPTH_TEST)
            groups = objects(factor / 2)
            if can_probe:
                if cached_groups is None:
                    cached_groups = list(groups)
                groups = cached_groups
                if output != size and frustum is None:
                    # Leave a pixel for rasterization and float rounding.
                    upper = (2 * (np.asarray(output) + 1) - size) / factor
                    groups = _corner_groups(groups, upper)
            program = _paint(
                ctx,
                scale,
                scene,
                view,
                config,
                pos,
                radii,
                visible,
                groups,
                _lighting,
                inverse_distance=inverse_distance,
            )
            for other, other_view, values, points, resolved in overlays:
                tint, radius, rods, enabled = resolved
                groups = _objects(
                    other,
                    points,
                    radius,
                    None,
                    rods,
                    False,
                    tint,
                    enabled,
                    config=values if other.appearance_doc else None,
                    weights=_depth_weights(points, enabled, values),
                )
                _paint(
                    ctx,
                    scale,
                    other,
                    other_view,
                    values,
                    points,
                    radius,
                    enabled,
                    groups,
                    inverse_distance=inverse_distance,
                )
            if cell and _cell_nodes:
                # Unlit vertex markers share depth with the cell but never occlude ambient light.
                nodes = _cell_nodes(box, factor / 2)
                program["sphere"].value = True
                program["gloss"].value = -1.0
                _instances(ctx, program, nodes, True)
            if layers:
                _overlay(
                    ctx,
                    target,
                    scene,
                    scale,
                    rot,
                    center,
                    view.opacity,
                    view.mode,
                    layers=layers,
                    inverse_distance=inverse_distance,
                )
            if cell and _cell_pass:
                kwargs = {"inverse_distance": inverse_distance} if standard else {}
                _cell_pass(ctx, target, program, box, factor / 2, **kwargs)
            # Filter premultiplied color and coverage together, including glass
            # and hidden cell lines. Unpremultiply once at output resolution.
            mode = "RGBa" if view.transparent else "RGB"
            im = Image.frombytes(mode, dims, target.read(components=len(mode)), "raw", mode, 0, -1)
        if ss > 1:
            im = im.resize(output, Image.Resampling.LANCZOS)
        if view.transparent:
            im = im.convert("RGBA")
            if ss > 1:
                # Lanczos can leave a one-unit color at zero coverage.
                im.paste((0, 0, 0, 0), mask=im.getchannel("A").point([255] + [0] * 255))
        if offset != (0, 0):
            shifted = Image.new(im.mode, size, clear)
            shifted.paste(im, offset)
            return shifted
        return im

    fit = 90
    if axes:
        basis = np.eye(3) if scene.molecular else scene.cell
        im, fit, pan = _framing.fixed_axes(
            draw,
            basis @ rot,
            size,
            clear,
            auto_fit,
            config=config["axes"],
            labels="xyz" if scene.molecular else "abc",
            placement=True,
            probe=draw if can_probe else None,
        )
        if auto_fit:
            offset = pan
    else:
        im = draw(fit)
    if camera is None:
        camera = Camera(
            size,
            center,
            rot,
            base_factor * fit / 180,
            half_depth,
            offset,
            axes,
            projection=view.projection,
            fov=view.fov,
        )
    elif axes != camera.axes:
        camera = replace(camera, axes=axes)
    clipped = bool(max(abs(lo[2]), abs(hi[2])) > half_depth)
    if frustum is not None:
        clipped |= frustum.outside(shift, camera.pixels_per_angstrom)
    else:
        xy = np.array([lo[:2], hi[:2]]) * camera.pixels_per_angstrom * [1, -1]
        # C1 translates an already rasterized image. Check both clipping rectangles.
        reach = np.maximum(abs(xy), abs(xy + offset))
        clipped |= bool(np.any(reach > np.array(size) / 2 + 1e-6))
    if clipped and not auto_fit:
        frame = scene.metadata.get("frame", frame)
        label = "Structure" if frame is None else f"Frame {frame}"
        warnings.warn(f"{label} extends outside the fixed camera", stacklevel=3)
    ids = depths = None
    if atom_id_map or depth_map:

        def groups():
            ppa = camera.pixels_per_angstrom
            for items, _, sphere in objects(ppa, picking=True):
                yield items, sphere, sphere
            if cell and _cell_nodes:
                yield _cell_nodes(box, ppa), True, False
            if cell and standard and _cell_pass:
                spec = config["cell"]
                inv = camera.inverse_distance
                yield list(_framing.edges(box, ppa, spec, inverse_distance=inv)), False, False
                if spec["node_size"]:
                    yield (
                        _framing.nodes(
                            box, ppa, spec["node_size"], spec["color"], inverse_distance=inv
                        ),
                        True,
                        False,
                    )

        ids, depths = _pick_atoms(
            acquire(),
            camera,
            groups(),
            visible,
            layers,
            atom_id_map=atom_id_map,
            depth_map=depth_map,
        )
    im.info["dpi"] = (view.dpi, view.dpi)
    if output is not None:
        save_image(im, output)
    if save_scene is not None:
        saved = replace(
            source_scene,
            view=replace(view, axes=axes),
            camera=camera,
            background="#{:02x}{:02x}{:02x}".format(*rgb_background),
        )
        if custom:
            saved.configure(cell=view.cell)
            saved.appearance_doc["frozen"]["background"] = saved.background
        saved.save(save_scene)
    if return_result:
        return RenderResult._capture(
            im,
            camera,
            scene,
            radii,
            visible,
            clipped,
            ids,
            depths,
            view=view,
            background=background,
        )
    return im
