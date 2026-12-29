"""Camera snapshots and projection into final Pillow pixels."""

from dataclasses import asdict, dataclass, field, replace

import numpy as np
from PIL import Image

from . import _metadata
from .appearance import image_vector, validate_projection


def focal_pixels(height, fov):
    """Pinhole focal length in final pixels for a vertical field of view in degrees."""
    return float(0.5 * height / np.tan(np.deg2rad(fov / 2)))


@dataclass(frozen=True)
class FrameInfo:
    """Source trajectory index and optional, unconverted simulation metadata."""

    index: int
    step: int | None = None
    time: float | None = None
    time_unit: str | None = None

    def __post_init__(self):
        for key in ("index", "step"):
            value = getattr(self, key)
            if key == "step" and value is None:
                continue
            if isinstance(value, bool) or not isinstance(value, (int, np.integer)):
                raise ValueError(f"Expected integer frame {key}")  # noqa: TRY004 - invalid metadata
            object.__setattr__(self, key, int(value))
        if self.index < 0:
            raise ValueError("Expected a nonnegative source frame index")
        if self.time is not None:
            if (
                isinstance(self.time, bool)
                or not isinstance(self.time, (int, float, np.integer, np.floating))
                or not np.isfinite(float(self.time))
            ):
                raise ValueError("Expected a finite frame time")
            object.__setattr__(self, "time", float(self.time))
        if self.time_unit is not None and (
            not isinstance(self.time_unit, str) or not self.time_unit.strip()
        ):
            raise ValueError("Expected a nonempty time_unit string")

    @classmethod
    def from_metadata(cls, metadata):
        """Return None for a standalone scene with no source frame number."""
        if "frame" not in metadata:
            return None
        return cls(
            metadata["frame"], metadata.get("step"), metadata.get("time"), metadata.get("time_unit")
        )

    def to_metadata(self):
        """Preserve the existing flat scene JSON keys, omitting unknown values."""
        values = {"frame": self.index}
        for key in ("step", "time", "time_unit"):
            value = getattr(self, key)
            if value is not None:
                values[key] = value
        return values


@dataclass(frozen=True)
class Camera:
    """Positive camera z points toward the observer. Pixel scale is measured at z=0."""

    size: tuple[int, int]
    center: tuple[float, float, float]
    rotation: tuple[tuple[float, ...], ...]
    pixels_per_angstrom: float
    half_depth: float
    offset: tuple[int, int] = (0, 0)
    axes: bool = False
    projection: str = "orthographic"
    fov: float = 45.0

    def __post_init__(self):
        object.__setattr__(self, "fov", validate_projection(self.projection, self.fov))
        if (
            len(self.size) != 2
            or any(type(n) is not int or n < 1 for n in self.size)
            or len(self.offset) != 2
            or any(type(n) is not int for n in self.offset)
            or type(self.axes) is not bool
        ):
            raise ValueError("Invalid camera size, integer pixel offset or axes")
        center = np.asarray(self.center, float)
        rot = np.asarray(self.rotation, float)
        if (
            center.shape != (3,)
            or not np.isfinite(center).all()
            or rot.shape != (3, 3)
            or not np.isfinite(rot).all()
            or not np.allclose(rot.T @ rot, np.eye(3), atol=1e-8, rtol=0)
            # For an orthonormal frame, the scalar triple product gives the
            # handedness without a LAPACK factorization during camera replay.
            or np.dot(np.cross(rot[0], rot[1]), rot[2]) <= 0
        ):
            raise ValueError("Expected a finite center and right-handed orthonormal rotation")
        for key in ("pixels_per_angstrom", "half_depth"):
            value = getattr(self, key)
            if isinstance(value, bool) or not np.isfinite(value) or value <= 0:
                raise ValueError(f"Invalid camera {key}")
            object.__setattr__(self, key, float(value))
        object.__setattr__(self, "size", tuple(self.size))
        object.__setattr__(self, "offset", tuple(self.offset))
        object.__setattr__(self, "center", tuple(center.tolist()))
        object.__setattr__(self, "rotation", tuple(map(tuple, rot.tolist())))
        if self.half_depth * self.inverse_distance >= 1:
            raise ValueError("Perspective eye must be outside the camera depth range")

    @property
    def inverse_distance(self):
        """Reciprocal eye distance in Å⁻¹, zero for an orthographic projection."""
        if self.projection == "orthographic":
            return 0.0
        return self.pixels_per_angstrom / focal_pixels(self.size[1], self.fov)

    @classmethod
    def fit(cls, scenes, **options):
        """Lock a common camera to the union of an iterable of scenes, without GL."""
        from ._views import _fit

        return _fit(scenes, shared=False, **options)

    @classmethod
    def shared_scale(cls, scenes, **options):
        """Return a common px/Å for independently centered panels of the same size."""
        from ._views import _fit

        return _fit(scenes, shared=True, **options)

    def to_dict(self):
        """JSON-compatible camera data. Restore with Camera(**data)."""
        return asdict(self)

    def transform(self, positions):
        """Map scene positions in Å to camera space in Å."""
        points = np.asarray(positions, float)
        if points.shape[-1:] != (3,) or not np.isfinite(points).all():
            raise ValueError("Expected finite Cartesian triples")
        return (points - self.center) @ self.rotation

    def _scale_at(self, depth):
        if self.projection == "orthographic":
            return self.pixels_per_angstrom
        w = 1 + depth * self.inverse_distance
        return self.pixels_per_angstrom / np.where(w > 0, w, np.nan)

    def project(self, positions):
        """Return (x, y) pixels, with NaN for points at or behind a perspective eye."""
        p = self.transform(positions)
        xy = p[..., :2] * [1, -1] * self._scale_at(-p[..., 2:3])
        return xy + np.asarray(self.size) / 2 + self.offset

    def depth(self, positions):
        """Signed distance in Å from the central plane, positive away from the viewer."""
        return -self.transform(positions)[..., 2]

    def unproject(self, xy, depth):
        """Invert project() using signed camera depth in Å, with NumPy broadcasting.

        Supply continuous (x, y) positions, e.g. (i+0.5, j+0.5) at pixel centers.
        Only finite depths represent points in scene space.
        """
        xy = np.asarray(xy, float)
        depth = np.asarray(depth, float)
        if xy.shape[-1:] != (2,) or not np.isfinite(xy).all() or not np.isfinite(depth).all():
            raise ValueError("Expected finite (x, y) coordinates and depth")
        plane = (xy - self.offset - np.asarray(self.size) / 2) / self.pixels_per_angstrom
        if self.projection == "perspective":
            w = 1 + depth * self.inverse_distance
            if np.any(w <= 0):
                raise ValueError("Cannot unproject at or behind the perspective eye")
            plane = plane * w[..., None]
        xyz = np.stack(np.broadcast_arrays(plane[..., 0], -plane[..., 1], -depth), axis=-1)
        return xyz @ np.asarray(self.rotation).T + self.center

    def contains(self, positions):
        """Check point centers against all six clipping planes, not occlusion."""
        xy = self.project(positions)
        original = xy - self.offset
        return np.all(
            (xy >= 0) & (xy < self.size) & (original >= 0) & (original < self.size), axis=-1
        ) & (np.abs(self.depth(positions)) <= self.half_depth)


@dataclass(frozen=True)
class ProjectedAtom:
    """One display instance. Old snapshots may not have input provenance."""

    display_index: int
    site: int
    image: tuple[int, int, int]
    element: str
    position: tuple[float, ...]
    center: tuple[float, float]
    depth: float
    radius_px: float
    enabled: bool
    in_frame: bool
    source_id: str | int | None
    source_position: tuple[float, ...] | None
    repeat_offset: tuple[int, ...] | None
    visible_pixels: int | None = None

    @property
    def visible(self) -> bool | None:
        """Whether any pixel center hits this instance, or None without an ID pass."""
        return None if self.visible_pixels is None else self.visible_pixels > 0


@dataclass(frozen=True)
class RenderResult:
    """Independent CPU snapshot with optional opaque geometry hits in output pixels."""

    image: Image.Image
    camera: Camera
    atoms: tuple[ProjectedAtom, ...]
    origin: tuple[float, ...]
    clipped: bool
    atom_id_map: np.ndarray | None = field(default=None, repr=False, compare=False)
    depth_map: np.ndarray | None = field(default=None, repr=False, compare=False)
    frame: FrameInfo | None = None
    _settings: _metadata.RenderSettings | None = field(default=None, repr=False, compare=False)

    def to_metadata(self) -> dict:
        """Return compact JSON-compatible measurements without images or arrays."""
        return _metadata.describe(self)

    def save_metadata(self, path, *, arrays=None, overwrite=True) -> None:
        """Write render metadata and optional {column_or_map: .npy path} files.

        Paths are interpreted from the working directory and recorded relative
        to the JSON. Request pixel maps during rendering to make them available.
        """
        _metadata.save(self, path, arrays, overwrite)

    @property
    def map_nbytes(self) -> int:
        """Bytes held by the two optional output arrays, excluding the RGB image."""
        return sum(m.nbytes for m in (self.atom_id_map, self.depth_map) if m is not None)

    def _column(self, name, dtype=float, width=None):
        """Materialize just one read-only array, keeping hidden and off-screen instances."""
        values = np.asarray([getattr(atom, name) for atom in self.atoms], dtype=dtype)
        if width is not None:
            values = values.reshape(len(self.atoms), width)
        values.setflags(write=False)
        return values

    @property
    def positions(self) -> np.ndarray:
        """Scene Cartesian positions in Å, shape (N, 3), in display order."""
        return self._column("position", width=3)

    @property
    def centers(self) -> np.ndarray:
        """Projected (x, y) centers in final image pixels, shape (N, 2)."""
        return self._column("center", width=2)

    @property
    def depths(self) -> np.ndarray:
        """Signed atom-center depths in Å, positive away from the viewer."""
        return self._column("depth")

    @property
    def radii_px(self) -> np.ndarray:
        """Radii in pixels at each atom's center depth, independent of supersampling."""
        return self._column("radius_px")

    @property
    def elements(self) -> np.ndarray:
        """Element symbols in display order."""
        return self._column("element", str)

    @property
    def site_ids(self) -> np.ndarray:
        """Expanded-cell site integers, repeated for periodic copies."""
        return self._column("site", np.int64)

    @property
    def images(self) -> np.ndarray:
        """Signed lattice translations for each site, shape (N, 3)."""
        return self._column("image", np.int64, width=3)

    @property
    def source_ids(self) -> np.ndarray | None:
        """Input IDs or row indices, or None for scenes without source identity."""
        if self.atoms and self.atoms[0].source_id is None:
            return None
        if self.atoms and isinstance(self.atoms[0].source_id, str):
            return self._column("source_id", str)
        try:
            return self._column("source_id", np.int64)
        except OverflowError:
            # Mixing small and large uint64 IDs can silently infer float64.
            return self._column("source_id", np.uint64)

    @property
    def visible_mask(self) -> np.ndarray | None:
        """True for atoms with at least one ID-map hit, or None without an ID pass."""
        if self.atom_id_map is None:
            return None
        return self._column("visible", bool)

    def _check_pixel(self, x, y):
        if any(isinstance(i, bool) or not isinstance(i, (int, np.integer)) for i in (x, y)):
            raise TypeError("Expected integer pixel indices")
        w, h = self.camera.size
        if not (0 <= x < w and 0 <= y < h):
            raise IndexError("Pixel outside image")

    def pick(self, x, y) -> ProjectedAtom | None:
        """Look up an output pixel from the top left. Background and non-atoms return None."""
        if self.atom_id_map is None:
            raise ValueError("Request atom_id_map=True to pick atoms")
        self._check_pixel(x, y)
        index = self.atom_id_map[y, x]
        return self.atoms[index] if index >= 0 else None

    def _depths(self):
        if self.depth_map is None:
            raise ValueError("Request depth_map=True for surface depth")
        return self.depth_map

    def depth_at(self, x, y) -> float | None:
        """Return signed surface depth in Å at pixel (x, y), or None for background."""
        depths = self._depths()
        self._check_pixel(x, y)
        value = depths[y, x]
        return float(value) if np.isfinite(value) else None

    def position_at(self, x, y, *, space="scene") -> np.ndarray | None:
        """Return an opaque hit in scene or absolute Å, or None for background."""
        origin = self._origin(space)
        depth = self.depth_at(x, y)
        if depth is None:
            return None
        return self.camera.unproject((x + 0.5, y + 0.5), depth) + origin

    def depth_mask(self, depth) -> np.ndarray:
        """Test a plane or (height, width) depth array against opaque surfaces.

        True means strictly nearer. Nonfinite entries in a layer are transparent.
        """
        base = self._depths()
        layer = np.asarray(depth)
        if layer.dtype.kind not in "iuf":
            raise TypeError("Expected numeric camera depth in Å")
        if layer.ndim == 0:
            if not np.isfinite(layer):
                raise ValueError("Expected a finite plane depth")
            return layer < base
        if layer.shape != base.shape:
            raise ValueError("Depth array must match the image height and width")
        return np.isfinite(layer) & (layer < base)

    def camera_for_origin(self, origin) -> Camera:
        """Keep the absolute camera fixed when rendering a grid with another origin."""
        origin = np.asarray(origin, float)
        if origin.shape != (3,) or not np.isfinite(origin).all():
            raise ValueError("Expected a finite grid origin in Å")
        return replace(self.camera, center=self.camera.center + (self.origin - origin))

    def _absolute_mask(self, layer):
        """Depth-test the overlap in layer pixels, without resampling or shifting RGB."""
        camera = self.camera
        other = layer.camera
        expected = self.camera_for_origin(layer.origin)
        if replace(other, center=expected.center) != expected:
            raise ValueError("Render the layer with camera=base.camera_for_origin(layer.origin)")
        # The other camera's center in our camera coordinates, including the
        # origin difference. Positive camera z is *toward* the viewer.
        delta = expected.transform(other.center)
        if camera.projection == "perspective" and delta.any():
            raise ValueError("Perspective layers need camera=base.camera_for_origin(layer.origin)")
        shift = delta[:2] * [1, -1] * camera.pixels_per_angstrom
        if not np.allclose(shift, np.rint(shift), atol=1e-7, rtol=0):
            raise ValueError(
                "Subpixel grid offset: render with camera=base.camera_for_origin(layer.origin)"
            )
        dx, dy = map(round, shift)
        depth, base = layer._depths(), self._depths()
        if not dx and not dy and delta[2] == 0:
            return self.depth_mask(depth), (0, 0)
        w, h = camera.size
        mask = np.zeros(depth.shape, dtype=bool)
        if abs(dx) >= w or abs(dy) >= h:
            return mask, (0, 0)
        x, y = max(0, dx), max(0, dy)
        nx, ny = w - abs(dx), h - abs(dy)
        rows = max(1, (1 << 18) // nx)
        for i in range(y, y + ny, rows):
            j = min(i + rows, y + ny)
            src = np.s_[i - dy : j - dy, x - dx : x - dx + nx]
            z = depth[src] - float(delta[2])
            mask[src] = (np.abs(z) <= camera.half_depth) & (z < base[i:j, x : x + nx])
        return mask, (dx, dy)

    def composite(self, layer, depth=None, *, space=None) -> Image.Image:
        """Return a depth-tested RGB or RGBA copy. Ties keep the original pixel.

        Pass a RenderResult from the same camera or a same-size RGB/RGBA Pillow
        image with a scalar or per-pixel depth in Å. Alpha blends after testing.
        For different grid origins choose scene-local or absolute alignment.
        Absolute alignment can translate whole pixels and adjust depth. Use
        camera_for_origin before rendering to avoid clipping and subpixel shifts.
        """
        offset = (0, 0)
        if isinstance(layer, RenderResult):
            if depth is not None:
                raise ValueError("Use the layer's own depth map")
            if space is None and not np.array_equal(self.origin, layer.origin):
                raise ValueError("Different grid origins: choose space='scene' or space='absolute'")
            if space == "absolute":
                mask, offset = self._absolute_mask(layer)
            else:
                if space not in (None, "scene") or layer.camera != self.camera:
                    raise ValueError("Use the same camera for space='scene'")
                mask = self.depth_mask(layer._depths())
            layer = layer.image
        else:
            if space is not None:
                raise ValueError("Only a RenderResult has a grid origin")
            if not isinstance(layer, Image.Image) or layer.mode not in ("RGB", "RGBA"):
                raise TypeError("Expected a RenderResult or RGB/RGBA Pillow image")
            if layer.size != self.image.size or depth is None:
                raise ValueError("Provide a same-size layer and its depth")
            mask = self.depth_mask(depth)
        mask = mask.astype(np.uint8)
        mask *= np.asarray(layer.getchannel("A")) if layer.mode == "RGBA" else 255
        result = self.image.copy()
        if result.mode == "RGBA":
            overlay = layer.convert("RGBA")
            overlay.putalpha(Image.fromarray(mask))
            result.alpha_composite(overlay, offset)
        else:
            result.paste(layer, offset, mask=Image.fromarray(mask))
        return result

    def atom(self, *, site, image=(0, 0, 0)):
        """Find one expanded site and periodic image, including disabled instances."""
        if isinstance(site, bool) or not isinstance(site, (int, np.integer)):
            raise TypeError("site must be an integer")
        shift = tuple(image_vector(image))
        for atom in self.atoms:
            if atom.site == site and atom.image == shift:
                return atom
        raise KeyError((site, shift))

    def _origin(self, space):
        if space == "scene":
            return 0.0
        if space == "absolute":
            return np.asarray(self.origin)
        raise ValueError("Use space='scene' or space='absolute'")

    def project(self, positions, *, space="scene"):
        """Project scene or absolute grid positions in Å into output pixels."""
        points = np.asarray(positions, float)
        if points.shape[-1:] != (3,):
            raise ValueError("Expected Cartesian triples")
        return self.camera.project(points - self._origin(space))

    @classmethod
    def _capture(
        cls,
        image,
        camera,
        scene,
        radii,
        visible,
        clipped,
        atom_id_map=None,
        depth_map=None,
        *,
        view=None,
        background=None,
    ):
        xy = camera.project(scene.positions)
        depth = camera.depth(scene.positions)
        radii_px = radii * camera._scale_at(depth)
        inside = camera.contains(scene.positions)
        counts = None
        if atom_id_map is not None:
            # Bound the indexing and bincount temporaries independently of height.
            counts = np.zeros(len(visible), dtype=np.intp)
            rows = max(1, (1 << 18) // atom_id_map.shape[1])
            for y in range(0, atom_id_map.shape[0], rows):
                block = atom_id_map[y : y + rows]
                counts += np.bincount(block[block >= 0], minlength=len(visible))
        instances = tuple(
            ProjectedAtom(
                i,
                int(scene.site_ids[i]),
                tuple(shift.tolist()),
                scene.symbols[i],
                tuple(scene.positions[i].tolist()),
                tuple(xy[i].tolist()),
                float(depth[i]),
                float(radii_px[i]),
                bool(visible[i]),
                bool(inside[i]),
                None if scene.source_ids is None else scene.source_ids[i].item(),
                None
                if scene.source_positions is None
                else tuple(scene.source_positions[i].tolist()),
                None if scene.repeat_offsets is None else tuple(scene.repeat_offsets[i].tolist()),
                None if counts is None else int(counts[i]),
            )
            for i, shift in enumerate(scene.images)
        )
        return cls(
            image,
            camera,
            instances,
            tuple(scene.metadata.get("origin", (0.0, 0.0, 0.0))),
            clipped,
            atom_id_map,
            depth_map,
            FrameInfo.from_metadata(scene.metadata),
            _metadata.RenderSettings.capture(scene, view or scene.view, background),
        )
