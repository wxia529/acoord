"""Keep mesh provenance with its immutable arrays, including on legacy list edits."""

from collections.abc import MutableSequence
from dataclasses import dataclass, replace
from weakref import ref

import numpy as np


def _array(value, name, index):
    try:
        a = np.asarray(value)
    except (ValueError, TypeError) as exc:
        raise ValueError(f"Surface {index}: invalid {name}") from exc
    if a.dtype.kind not in "iuf" or not np.isfinite(a).all():
        raise ValueError(f"Surface {index}: expected finite {name}")
    return a


def _readonly(a):
    # Don't change the write flag on arrays owned by callers.
    if a.flags.writeable:
        a = a.copy()
        a.flags.writeable = False
    return a


@dataclass(frozen=True, eq=False)
class Mesh:
    data: tuple
    sign: str | None = None
    automatic: bool = False
    phase: bool = False
    palette: str | None = None
    iso: float | None = None
    image: tuple | None = None
    opacity: float | None = None

    def __post_init__(self):
        if self.opacity is not None and (
            type(self.opacity) not in (int, float) or not 0 <= self.opacity <= 1
        ):
            raise ValueError("Expected opacity in [0, 1]")
        if self.iso is not None and (
            type(self.iso) not in (int, float)
            or not np.isfinite(self.iso)
            or self.iso <= 0
        ):
            raise ValueError("Expected positive iso")
        if self.image is not None and (
            len(self.image) != 3 or any(type(i) is not int for i in self.image)
        ):
            raise ValueError("Expected three integer image offsets")

    def __iter__(self):
        return iter(self.data)

    def __getitem__(self, key):
        return self.data[key]

    def __len__(self):
        return 4

    def shifted(self, delta):
        points = self[0] + delta
        points.flags.writeable = False
        return replace(self, data=(points, *self[1:]))

    @classmethod
    def checked(cls, item, index, previous=None, *, external=False):
        if isinstance(item, Surface):
            return item._mesh
        if isinstance(item, cls):
            return item
        try:
            p, n, f, c = item
        except (TypeError, ValueError) as exc:
            raise ValueError(
                f"Surface {index}: expected vertices, normals, faces, colors"
            ) from exc
        same = previous is not None and all(a is b for a, b in zip((p, n, f), previous))
        if not same:
            p = _array(p, "vertices", index)
            f = _array(f, "faces", index)
            if p.ndim != 2 or p.shape[1] != 3 or not len(p):
                raise ValueError(f"Surface {index}: expected N×3 vertices")
            if (
                f.ndim != 2
                or f.shape[1] != 3
                or not len(f)
                or f.dtype.kind not in "iu"
                or f.min() < 0
                or f.max() >= len(p)
            ):
                raise ValueError(f"Surface {index}: invalid triangle faces")
            if external:
                a, b, d = np.asarray(p, float)[f].transpose(1, 0, 2)
                cross = np.cross(b - a, d - a)
                if not np.isfinite(cross).all() or np.any(~cross.any(axis=1)):
                    raise ValueError(f"Surface {index}: degenerate triangle")
                if n is None:
                    n = np.zeros(p.shape, float)
                    for col in f.T:
                        np.add.at(n, col, cross)
                    lengths = np.linalg.norm(n, axis=1, keepdims=True)
                    if not np.isfinite(lengths).all() or np.any(lengths == 0):
                        raise ValueError(
                            f"Surface {index}: undefined normals, check winding or unused vertices"
                        )
                    n /= lengths
            n = _array(n, "normals", index)
            if n.shape != p.shape or (external and np.any(~n.any(axis=1))):
                raise ValueError(f"Surface {index}: invalid normals for vertices")
            p, n, f = (
                _readonly(p),
                _readonly(n),
                _readonly(np.asarray(f, dtype="i", order="C")),
            )
        c = _array(c, "colors", index)
        if c.shape not in ((3,), p.shape) or c.min() < 0 or c.max() > 1:
            raise ValueError(f"Surface {index}: expected RGB or N×3 colors in [0, 1]")
        data = (p, n, f, tuple(c.tolist()) if c.ndim == 1 else _readonly(c))
        if same:
            return replace(previous, data=data, automatic=False, palette=None)
        return cls(data)


class Surface:
    """A scene-local triangle surface. Iteration yields the legacy four mesh arrays."""

    def __init__(self, mesh, owner):
        self._mesh = mesh
        self._owner = ref(owner)
        self._origin = owner._metadata.get("origin", (0, 0, 0))

    vertices = property(lambda self: self._mesh[0])
    normals = property(lambda self: self._mesh[1])
    faces = property(lambda self: self._mesh[2])
    colors = property(lambda self: self._mesh[3])
    sign = property(lambda self: self._mesh.sign)
    iso = property(lambda self: self._mesh.iso)
    image = property(lambda self: self._mesh.image)
    opacity = property(lambda self: self._mesh.opacity)

    def __len__(self):
        return 4

    def __getitem__(self, key):
        return self._mesh[key]

    def __iter__(self):
        return iter(self._mesh)

    def set_colors(self, rgb):
        """Replace uniform or vertex RGB without changing geometry or material."""
        owner = self._owner()
        index = owner.index(self) if owner is not None else 0
        self._mesh = Mesh.checked((*self[:3], rgb), index, self._mesh)
        if owner is not None:
            owner._sync()
        return self

    def sample(self, grid, *, kpoint=None):
        """Sample at absolute vertex positions in Å. Open-axis misses return NaN."""
        from .grid import Grid

        if not isinstance(grid, Grid):
            raise TypeError("Surface.sample expects a Grid")
        return grid.sample(self.vertices + self._origin, kpoint=kpoint)


class Surfaces(MutableSequence):
    """Validate a complete edit before publishing it and refreshing legacy sign lists."""

    def __init__(self, items, metadata, automatic, signs):
        self._metadata = metadata
        self._items = []
        for i, item in enumerate(items):
            mesh = Mesh.checked(item, i)
            if not isinstance(item, (Mesh, Surface)):
                auto = automatic[i] if i < len(automatic) else None
                sign = signs[i] if i < len(signs) else auto
                mesh = replace(mesh, sign=sign, automatic=bool(auto))
            self._items.append(Surface(mesh, self))
        self.automatic = []
        self.signs = []
        self._sync()

    def _sync(self):
        self.signs[:] = [m.sign for m in self] if any(m.sign for m in self) else []
        self.automatic[:] = (
            [m.sign if m._mesh.automatic else None for m in self] if self.signs else []
        )
        phases = [m._mesh for m in self if m._mesh.phase]
        if not phases:
            self._metadata.pop("phase", None)
        elif "phase" in self._metadata and not all(m.palette == "E3" for m in phases):
            self._metadata["phase"].pop("palette", None)

    def __len__(self):
        return len(self._items)

    def __getitem__(self, key):
        return self._items[key]

    def __add__(self, other):
        return self._items + list(other)

    def copy(self):
        return self._items.copy()

    def __setitem__(self, key, value):
        if isinstance(key, slice):
            old = self._items[key]
            start = key.indices(len(self))[0]
            value = [
                Surface(
                    Mesh.checked(v, start + i, old[i]._mesh if i < len(old) else None),
                    self,
                )
                for i, v in enumerate(value)
            ]
        else:
            value = Surface(Mesh.checked(value, key, self._items[key]._mesh), self)
        self._items[key] = value
        self._sync()

    def __delitem__(self, key):
        del self._items[key]
        self._sync()

    def insert(self, index, value):
        self._items.insert(index, Surface(Mesh.checked(value, index), self))
        self._sync()

    def extend(self, values):
        self[len(self) :] = values
