"""Optional VTK Flying Edges. Only the first VASP charge block is read."""

import numpy as np


def contours(f, cell, iso, unit):
    if unit not in ("bohr", "angstrom") or not np.isfinite(iso) or iso <= 0:
        raise ValueError("Expected positive iso and unit bohr or angstrom")
    try:
        from vtkmodules.util.numpy_support import numpy_to_vtk, vtk_to_numpy
        from vtkmodules.vtkCommonDataModel import vtkImageData
        from vtkmodules.vtkFiltersCore import vtkFlyingEdges3D
    except ImportError as exc:
        raise RuntimeError("Install acoord[iso] for density rendering") from exc
    line = next((l for l in f if l.strip()), "")
    shape = np.array(line.split(), int)
    if len(shape) != 3 or min(shape) < 2:
        raise ValueError("Invalid density dimensions")
    count = int(shape.prod())
    values = np.fromfile(f, sep=" ", count=count)
    if values.size != count or not np.isfinite(values).all():
        raise ValueError("Incomplete density grid")
    rho = values.reshape(shape, order="F") / abs(np.linalg.det(cell))
    grid = vtkImageData()
    grid.SetDimensions(*(shape + 1))
    padded = np.pad(rho, [(0, 1)] * 3, mode="wrap").astype("f").ravel(order="F")
    grid.GetPointData().SetScalars(numpy_to_vtk(padded))
    level = iso / 0.529177211**3 if unit == "bohr" else iso
    transform = cell / shape[:, None]
    meshes = []
    for value, color in [(level, (1, 1, 0)), (-level, (0, 1, 1))]:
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
        meshes.append((pos, normal, ids, color))
    if not meshes:
        raise ValueError("No contours at this threshold. Check iso and unit.")
    return meshes
