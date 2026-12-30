"""Batch closed cylinders and arrows into one triangle surface per call."""

from dataclasses import replace

import numpy as np

from ._surfaces import Mesh, _array


def _triples(value, name, index):
    a = _array(value, name, index)
    if a.shape == (3,) or a.shape == (0,):
        a = a.reshape(-1, 3)
    if a.ndim != 2 or a.shape[1] != 3:
        raise ValueError(f"Expected N×3 {name}")
    return a.astype(float, copy=False)


def strokes(scene, starts, data, radius, colors, *, scale=None):
    """Use flat caps and separate rim normals so sharp edges stay sharp."""
    index = len(scene.surfaces)
    arrows = scale is not None
    a = _triples(starts, "origins" if arrows else "starts", index)
    b = _triples(data, "vectors" if arrows else "ends", index)
    if a.shape != b.shape:
        raise ValueError("Expected matching coordinate counts")
    for name, value in (("radius", radius), ("scale", scale if arrows else 1)):
        x = _array(value, name, index)
        if x.ndim or x <= 0:
            raise ValueError(f"Expected positive {name}")
    rgb = _array(colors, "colors", index)
    if rgb.shape not in ((3,), a.shape) or np.any((rgb < 0) | (rgb > 1)):
        raise ValueError("Expected RGB or one RGB per input row in [0, 1]")

    end = a + b * scale if arrows else b
    delta = end - a
    lengths = np.linalg.norm(delta, axis=1)
    if not np.isfinite(lengths).all():
        raise ValueError("Non-finite stroke length")
    keep = lengths > 0
    if not keep.any():
        return None
    if rgb.ndim == 2:
        rgb = rgb[keep]
    mesh = _batch(a[keep], end[keep], lengths[keep, None], radius, rgb, arrows, index)
    scene.surfaces.append(mesh)
    return scene.surfaces[-1]


def _batch(start, end, length, radius, rgb, arrows, index):
    """Create one indexed mesh, sharing the same face layout across input rows."""
    sides = 10
    count = 6 * sides + 1 if arrows else 4 * sides
    points = np.empty((len(start), count, 3))
    normals = np.empty(points.shape, dtype="f")
    # Keep temporary ring offsets and cone normals bounded for large fields.
    for first in range(0, len(start), 1024):
        rows = slice(first, first + 1024)
        _fill(
            points[rows],
            normals[rows],
            start[rows],
            end[rows],
            length[rows],
            radius,
            arrows,
            sides,
        )

    i = np.arange(sides, dtype="i")
    j = (i + 1) % sides
    fan = np.column_stack((np.zeros_like(i[1:-1]), i[1:-1], j[1:-1]))
    faces = [
        np.column_stack((i, j, i + sides)),
        np.column_stack((j, j + sides, i + sides)),
        fan[:, ::-1] + 2 * sides,
    ]
    if arrows:
        faces.extend(
            [
                np.column_stack((j, i, i + sides)) + 3 * sides,
                np.column_stack((j, i + sides, j + sides)) + 3 * sides,
                np.column_stack((i, j, np.full_like(i, sides))) + 5 * sides,
            ]
        )
    else:
        faces.append(fan + 3 * sides)
    indices = np.vstack(faces) + np.arange(len(start), dtype="i")[:, None, None] * count
    if rgb.ndim == 2:
        rgb = np.repeat(rgb, count, axis=0)
        rgb.flags.writeable = False
    for array in (points, normals, indices):
        array.flags.writeable = False
    mesh = Mesh.checked(
        (points.reshape(-1, 3), normals.reshape(-1, 3), indices.reshape(-1, 3), rgb),
        index,
    )
    return replace(mesh, opacity=1.0)


def _fill(points, normals, start, end, length, radius, arrows, sides):
    axis = (end - start) / length
    # The least aligned Cartesian axis keeps the cross product well conditioned.
    u = np.cross(axis, np.eye(3)[np.argmin(abs(axis), axis=1)])
    u /= np.linalg.norm(u, axis=1, keepdims=True)
    v = np.cross(axis, u)
    angle = np.arange(sides)[:, None] * (2 * np.pi / sides)
    radial = u[:, None] * np.cos(angle) + v[:, None] * np.sin(angle)
    shaft = radius
    neck = end
    if arrows:
        shaft = np.minimum(radius, length * 0.08)
        head = np.minimum(6 * shaft, length * 0.35)
        neck = end - axis * head

    # Rings 0/1 form the shaft, 2/3 the flat end faces. Arrows add
    # an inner rim under the head, a cone rim and a single tip.
    count = points.shape[1]
    rings = points[:, : count - int(arrows)].reshape(len(start), -1, sides, 3)
    n = normals[:, : count - int(arrows)].reshape(rings.shape)
    offset = radial * np.asarray(shaft).reshape(-1, 1, 1)
    rings[:, 0] = start[:, None] + offset
    rings[:, 1] = neck[:, None] + offset
    rings[:, 2] = rings[:, 0]
    n[:, 0] = n[:, 1] = radial
    n[:, 2] = -axis[:, None]
    if arrows:
        rings[:, 3] = neck[:, None] + 2.4 * offset
        rings[:, 4] = rings[:, 1]
        rings[:, 5] = rings[:, 3]
        n[:, 3] = n[:, 4] = -axis[:, None]
        cone = radial + (axis * (2.4 * shaft / head))[:, None]
        n[:, 5] = cone / np.linalg.norm(cone, axis=2, keepdims=True)
        points[:, -1] = end
        normals[:, -1] = axis
    else:
        rings[:, 3] = rings[:, 1]
        n[:, 3] = axis[:, None]
