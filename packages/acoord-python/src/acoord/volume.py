"""Optional VTK Flying Edges. Signed contours on affine grids."""

import numpy as np


def _join_normals(points, normals, shape, periodic):
    """Join one-sided VTK normals where periodic faces, edges or corners meet."""
    # Match samples in grid coordinates before the affine transform introduces roundoff.
    edge = np.any(((points == 0) | (points == shape)) & periodic, axis=1)
    if not edge.any():
        return
    keys = points[edge]
    keys[(keys == shape) & periodic] = 0
    unique, group = np.unique(keys, axis=0, return_inverse=True)
    group = group.ravel()
    sums = np.zeros_like(unique)
    np.add.at(sums, group, normals[edge])
    lengths = np.linalg.norm(sums, axis=1, keepdims=True)
    # At a degenerate tangent the opposing normals may cancel.
    normals[edge] = np.divide(
        sums[group], lengths[group], out=normals[edge], where=lengths[group] > 1e-7
    )


def potential_colors(potential, pos, limit):
    bound = limit if limit is not None else np.max(np.abs(potential.values))
    if not np.isfinite(bound) or bound <= 0:
        raise ValueError("Expected positive potential range")
    t = potential.sample(pos).clip(-bound, bound) / bound
    if not np.isfinite(t).all():
        raise ValueError("Potential does not cover surface")
    return np.column_stack((1 + t.clip(max=0), 1 - abs(t), 1 - t.clip(0)))


def contours(
    field, iso, unit, potential=None, limit=None, sign="both", colors=None, *,
    signed=False, join_periodic=False,
):
    if np.iscomplexobj(field.values):
        raise ValueError("Complex grids require phase=True or --phase")
    if potential is not None and np.iscomplexobj(potential.values):
        raise ValueError("Potential mapping requires a real field")
    if unit not in ("bohr", "angstrom") or not np.isfinite(iso) or iso <= 0:
        raise ValueError("Expected positive iso and unit bohr or angstrom")
    try:
        from vtkmodules.util.numpy_support import numpy_to_vtk, vtk_to_numpy
        from vtkmodules.vtkCommonDataModel import vtkImageData
        from vtkmodules.vtkFiltersCore import vtkFlyingEdges3D
    except ImportError as exc:
        raise RuntimeError("Install acoord[iso] for density rendering") from exc
    from .spec import VESTA

    shape = np.array(field.values.shape)
    rho = field.values
    grid = vtkImageData()
    grid.SetDimensions(*(shape + field.periodic))
    padded = np.pad(
        rho.astype("f", copy=False), [(0, int(p)) for p in field.periodic], mode="wrap"
    ).ravel(order="F")
    grid.GetPointData().SetScalars(numpy_to_vtk(padded))
    level = iso / 0.529177211**3 if unit == "bohr" and field.unit == "e/Å³" else iso
    transform = field.steps
    meshes = []
    if sign not in ("both", "positive", "negative"):
        raise ValueError("Unknown contour sign")
    for label, value in [("positive", level), ("negative", -level)]:
        if sign not in ("both", label):
            continue
        code = (colors or {}).get(label, VESTA["isosurface"][label])
        color = tuple(x / 255 for x in bytes.fromhex(code.removeprefix("#")))
        if len(color) != 3:
            raise ValueError("Expected RGB hex")
        alg = vtkFlyingEdges3D()
        alg.SetInputData(grid)
        alg.SetValue(0, value)
        alg.ComputeNormalsOn()
        alg.Update()
        mesh = alg.GetOutput()
        if not mesh.GetNumberOfPolys():
            continue
        points = vtk_to_numpy(mesh.GetPoints().GetData())
        normals = vtk_to_numpy(mesh.GetPointData().GetNormals())
        if join_periodic and field.periodic.any():
            _join_normals(points, normals, shape, field.periodic)
        pos = points @ transform
        normal = normals @ np.linalg.inv(transform).T
        ids = (
            vtk_to_numpy(mesh.GetPolys().GetConnectivityArray())
            .reshape(-1, 3)
            .astype("i")
        )
        pos += field.origin
        if potential is not None:
            color = potential_colors(potential, pos, limit)
        mesh_data = (pos, normal, ids, color)
        meshes.append((label, mesh_data) if signed else mesh_data)
    if not meshes:
        raise ValueError("No contours at this threshold. Check iso and unit.")
    return meshes
