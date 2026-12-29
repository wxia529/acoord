"""Optional VTK Flying Edges. Signed contours on affine grids."""

import numpy as np


def contours(field, iso, unit, potential=None, limit=None, sign="both", colors=None, *, signed=False):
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
        pos = vtk_to_numpy(mesh.GetPoints().GetData()) @ transform
        normal = (
            vtk_to_numpy(mesh.GetPointData().GetNormals()) @ np.linalg.inv(transform).T
        )
        ids = (
            vtk_to_numpy(mesh.GetPolys().GetConnectivityArray())
            .reshape(-1, 3)
            .astype("i")
        )
        pos += field.origin
        if potential is not None:
            bound = limit if limit is not None else np.max(np.abs(potential.values))
            if not np.isfinite(bound) or bound <= 0:
                raise ValueError("Expected positive potential range")
            t = potential.sample(pos).clip(-bound, bound) / bound
            if not np.isfinite(t).all():
                raise ValueError("Potential does not cover surface")
            color = np.column_stack((1 + t.clip(max=0), 1 - abs(t), 1 - t.clip(0)))
        mesh_data = (pos, normal, ids, color)
        meshes.append((label, mesh_data) if signed else mesh_data)
    if not meshes:
        raise ValueError("No contours at this threshold. Check iso and unit.")
    return meshes
